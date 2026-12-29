import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, PALETTES, PIECES, RULES, levelHint, makeLevel } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

function availableStorage() {
  try { return sdkStorage; } catch { return null; }
}

const game = createGame(availableStorage());
const audio = createAudio();
const dom = Object.fromEntries([...document.querySelectorAll('[id]')].map((element) => [element.id, element]));
const renderer = createRenderer(dom.field);
const beatLights = [...dom['beat-display'].children];
const draft = [...'.g.s..b.g.p..j.g.s......'];
let screen = 'title';
let visiblePhase = '';
let musicReset = true;
let pending = 0;
let resultAction = 'restart';
let lastScore = '';
let lastGems = '';
let lastProgress = -1;
let lastCue = '';
let lastForm = '';
let lastBeat = -1;

function action(type) {
  const oldPhase = game.phase;
  if (!game.action(type)) return false;
  if (type === 'resume' || type === 'start' || type === 'restart' || type === 'next_level') {
    pending = 0;
    musicReset = true;
  }
  if (oldPhase !== game.phase || type === 'restart') syncPhase(true);
  return true;
}

window.__omGame = Object.freeze({
  getState: game.getState,
  getStats: game.getStats,
  sendAction: action,
  runSelfTests,
});

function focusButton(id) {
  dom[id].focus({ preventScroll: true });
}

function show(name, focus) {
  screen = name;
  for (const id of ['title', 'stages', 'editor', 'pause-screen', 'results']) dom[id].hidden = id !== name;
  dom.hud.hidden = !['playfield', 'pause-screen', 'results'].includes(name);
  dom.pause.hidden = name !== 'playfield';
  if (focus) focusButton(focus);
}

function title(focus = 'play') {
  game.title();
  visiblePhase = game.phase;
  dom['selected-number'].textContent = 'TRACK ' + String(game.index + 1).padStart(2, '0') + ' / 10';
  dom['selected-name'].textContent = game.level.name;
  show('title', focus);
}

function stages() {
  const grid = dom['stage-grid'];
  const { unlocked, bests } = game.progress;
  dom['stage-count'].textContent = (unlocked + 1) + ' / ' + LEVELS.length + ' UNLOCKED';
  grid.replaceChildren(...LEVELS.map((level, index) => {
    const button = document.createElement('button');
    const number = document.createElement('span');
    const name = document.createElement('strong');
    const status = document.createElement('small');
    button.type = 'button';
    button.className = 'stage';
    button.classList.toggle('is-selected', index === game.index);
    button.setAttribute('aria-pressed', index === game.index);
    button.disabled = index > unlocked;
    number.textContent = 'TRACK ' + String(index + 1).padStart(2, '0');
    name.textContent = level.name;
    status.textContent = button.disabled ? 'Locked' : bests[index] ? 'Best ' + bests[index].toLocaleString() : level.bpm + ' BPM';
    button.append(number, name, status);
    button.addEventListener('click', () => {
      if (game.select(index)) title();
    });
    return button;
  }));
  show('stages', 'from-stages');
}

function paintCell(button, index) {
  const kind = draft[index];
  button.classList.toggle('filled', kind !== '.');
  button.setAttribute('aria-label', 'Beat ' + (index + 1) + ', ' + PIECES[kind]);
  button.lastElementChild.textContent = PIECES[kind];
}

function setupEditor() {
  for (const [kind, label] of Object.entries(PIECES)) dom.piece.add(new Option(label, kind));
  dom.piece.value = 's';
  draft.forEach((_, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'beat-cell';
    const number = document.createElement('small');
    number.textContent = String(index + 1).padStart(2, '0');
    button.append(number, document.createElement('span'));
    paintCell(button, index);
    button.addEventListener('click', () => {
      draft[index] = dom.piece.value;
      paintCell(button, index);
    });
    dom['beat-grid'].append(button);
  });
}

function editor() {
  game.title();
  visiblePhase = game.phase;
  show('editor', 'from-editor');
}

function exitRun() {
  const custom = game.custom;
  game.title();
  visiblePhase = game.phase;
  if (custom) editor();
  else stages();
}

function results() {
  const won = game.phase === 'victory';
  const hasNext = won && !game.custom && game.index + 1 < LEVELS.length;
  const stats = game.getStats();
  dom['result-tag'].textContent = won ? 'TRACK CLEARED' : 'RUN ENDED';
  dom['result-heading'].textContent = won ? game.level.name : 'Beat broken';
  dom['result-note'].textContent = won
    ? (hasNext ? 'Next track unlocked' : game.custom ? 'Practice track complete' : 'All ten tracks cleared')
    : game.run.reason;
  dom['result-score'].textContent = stats.score.toLocaleString();
  dom['result-gems'].textContent = stats.gemCount + '/' + game.level.gems;
  dom['result-progress'].textContent = stats.progress + '%';
  dom['result-primary'].textContent = hasNext ? 'Next track' : won && game.custom ? 'Back to editor' : won ? 'Replay track' : 'Try again';
  resultAction = hasNext ? 'next_level' : won && game.custom ? 'editor' : 'restart';
  dom['result-retry'].hidden = resultAction === 'restart';
  dom['result-exit'].textContent = game.custom ? 'Editor' : 'Track select';
  dom['result-exit'].hidden = resultAction === 'editor';
  show('results', 'result-primary');
}

function syncPhase(force = false) {
  if (visiblePhase === game.phase && !force) return;
  const before = visiblePhase;
  visiblePhase = game.phase;
  if (game.phase === 'playing') {
    dom['run-stage'].textContent = game.custom ? 'PRACTICE' : 'TRACK ' + String(game.index + 1).padStart(2, '0');
    dom['run-title'].textContent = game.level.name;
    show('playfield');
    document.activeElement?.blur();
    if (before === 'paused') musicReset = true;
    updateHud();
  } else if (game.phase === 'paused') {
    show('pause-screen', 'resume');
  } else if (game.phase === 'victory' || game.phase === 'gameover') {
    updateHud();
    results();
  }
}

function updateHud() {
  const { run, level } = game;
  const score = run.score.toLocaleString();
  const gems = run.gems + '/' + level.gems;
  const form = (run.triangle ? 'TRIANGLE' : 'CUBE') + (run.shield ? ' + SHIELD' : '');
  const progress = Math.min(100, Math.floor(run.x * 100 / level.finish));
  const cue = levelHint(level, run);
  const light = run.beat % 4;
  if (score !== lastScore) dom.score.textContent = lastScore = score;
  if (gems !== lastGems) dom.gems.textContent = lastGems = gems;
  if (form !== lastForm) dom.form.textContent = lastForm = form;
  if (cue !== lastCue) dom.cue.textContent = lastCue = cue;
  if (light !== lastBeat) {
    beatLights.forEach((item, index) => item.classList.toggle('active', index === light));
    lastBeat = light;
  }
  if (progress !== lastProgress) {
    dom.progress.value = lastProgress = progress;
    dom.percent.textContent = progress + '%';
  }
}

function input(type) {
  audio.unlock();
  action(type);
}

dom.sound.addEventListener('click', () => {
  audio.unlock();
  const muted = audio.toggle();
  dom.sound.setAttribute('aria-pressed', muted);
  dom['sound-label'].textContent = muted ? 'SOUND OFF' : 'SOUND ON';
});
dom.play.addEventListener('click', () => input('start'));
dom.choose.addEventListener('click', stages);
dom['open-editor'].addEventListener('click', editor);
dom['from-stages'].addEventListener('click', () => title('choose'));
dom['from-editor'].addEventListener('click', () => title('open-editor'));
dom['clear-editor'].addEventListener('click', () => {
  draft.fill('.');
  [...dom['beat-grid'].children].forEach(paintCell);
});
dom['test-track'].addEventListener('click', () => {
  audio.unlock();
  game.start(makeLevel('Beat Editor', 'ion', 115, 125, 'Test your pattern.', draft.join('')));
  pending = 0;
  musicReset = true;
  syncPhase(true);
});
dom.pause.addEventListener('click', () => action('pause'));
dom.resume.addEventListener('click', () => input('resume'));
dom['pause-restart'].addEventListener('click', () => input('restart'));
dom['pause-exit'].addEventListener('click', exitRun);
dom['result-primary'].addEventListener('click', () => resultAction === 'editor' ? editor() : input(resultAction));
dom['result-retry'].addEventListener('click', () => input('restart'));
dom['result-exit'].addEventListener('click', exitRun);
dom.field.addEventListener('pointerdown', (event) => {
  if (event.isPrimary && event.button === 0 && screen === 'playfield') {
    event.preventDefault();
    input('jump');
  }
});

window.addEventListener('keydown', (event) => {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.code === 'Escape') {
    if (screen === 'stages' || screen === 'editor') title(screen === 'stages' ? 'choose' : 'open-editor');
    else if (screen === 'results') exitRun();
    else if (game.phase === 'playing') action('pause');
    else if (game.phase === 'paused') input('resume');
    return;
  }
  if (['Space', 'KeyW', 'ArrowUp'].includes(event.code) && screen === 'playfield') {
    if (event.code === 'Space' && event.target === dom.pause) return;
    event.preventDefault();
    input('jump');
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') action('pause');
});

let lastFrame;
function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(RULES.maxFrame, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  if (game.phase === 'playing') {
    pending += dt;
    while (pending + 1e-8 >= RULES.fixedStep && game.phase === 'playing') {
      game.step(RULES.fixedStep);
      pending -= RULES.fixedStep;
    }
    updateHud();
    if (game.phase === 'playing') {
      audio.sync(game.run, game.level, musicReset);
      musicReset = false;
    }
  }
  for (const event of game.events) {
    renderer.effect(event, PALETTES[game.level.palette]);
    audio.effect(event);
  }
  game.events.length = 0;
  syncPhase();
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

setupEditor();
title(null);
renderer.resize();
new ResizeObserver(renderer.resize).observe(dom.cabinet);
requestAnimationFrame(frame);

async function registerOfflineCache() {
  if (!window.isSecureContext || window.origin === 'null') return;
  try {
    await navigator.serviceWorker?.register('./sw.js');
  } catch {
    // Some preview environments block access to the service worker getter itself.
  }
}

registerOfflineCache();
bootstrapGameSdk('d83adcicdqbc73c7oqc0-sv');
