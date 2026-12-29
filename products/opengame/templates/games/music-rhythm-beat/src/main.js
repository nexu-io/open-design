import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LANES, STAGES, RULES, clamp } from './config.js';
import { RhythmGame, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { NeonSynth } from './audio.js';

const STORAGE_SLOT = 'neon-rhythm-beat.records.v2';
const byId = id => document.getElementById(id);
const canvas = byId('stage');
const audio = new NeonSynth();
const game = new RhythmGame(judgment => {
  renderer.judgment(judgment);
  audio.hit(judgment.type, judgment.lane, game.stage, game.chart, elapsed());
});

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

const renderer = new Renderer(canvas);
const title = byId('title-screen');
const end = byId('end-screen');
const hud = byId('hud');
const stageSelect = byId('stage-select');
const previous = byId('previous');
const next = byId('next');
const play = byId('play');
const pause = byId('pause');
const primary = byId('continue');
const retry = byId('retry');
const score = byId('score');
const accuracy = byId('accuracy');
const progress = byId('progress-fill');
const records = readRecords();
let runStarted = performance.now();
let heldTime = 0;
let primaryAction = 'restart';

function readRecords() {
  try {
    const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    if (Array.isArray(saved)) return saved;
  } catch {
    // A restricted iframe can still play without saved records.
  }
  return [];
}

function elapsed(now = performance.now()) {
  return heldTime + Math.max(0, (now - runStarted) / 1000);
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  const type = data?.type ?? data?.action;
  switch (type) {
    case 'tap':
    case 'hit':
      return game.tap(data.lane, elapsed());
    case 'lane_1':
    case 'lane_2':
    case 'lane_3':
    case 'lane_4':
      return game.tap(Number(type.at(-1)) - 1, elapsed());
    case 'select_stage':
      if (game.phase !== 'title' || !STAGES[data.level - 1] || !Number.isInteger(data.level)) return false;
      game.configure(data.level - 1);
      showScreen();
      return true;
    case 'menu':
      audio.stop();
      game.configure();
      renderer.reset();
      showScreen(play);
      return true;
    case 'start':
    case 'restart':
    case 'next_level': {
      const level = type === 'next_level' ? game.level + 1 : (data.level ?? game.level + 1) - 1;
      if (!Number.isInteger(level) || !STAGES[level]) return false;
      audio.stop();
      audio.unlock();
      game.start(level);
      renderer.reset();
      heldTime = 0;
      runStarted = performance.now();
      showScreen();
      return true;
    }
    case 'pause':
      if (game.phase !== 'playing') return false;
      heldTime = elapsed();
      game.phase = 'paused';
      audio.stop();
      showScreen(primary);
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      audio.unlock();
      runStarted = performance.now();
      game.phase = 'playing';
      showScreen();
      return true;
    default:
      return false;
  }
}

function trackName(level) {
  return String(level + 1).padStart(2, '0') + ' / ' + STAGES[level].name;
}

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function showScreen(focusTarget) {
  const inTitle = game.phase === 'title';
  const playing = game.phase === 'playing';
  title.hidden = !inTitle;
  hud.hidden = !playing;
  end.hidden = inTitle || playing;
  if (focusTarget) focusTarget.focus({ preventScroll: true });
  if (inTitle) {
    const record = records[game.level];
    stageSelect.value = String(game.level + 1);
    previous.disabled = game.level === 0;
    next.disabled = game.level === STAGES.length - 1;
    byId('stage-tempo').textContent = game.stage.bpm + ' BPM';
    byId('stage-difficulty').textContent = game.stage.difficulty;
    byId('stage-record').textContent = Number.isFinite(record?.score)
      ? record.rank + ' / ' + record.score.toLocaleString('en-US')
      : '';
  } else if (playing) {
    byId('track-label').textContent = trackName(game.level);
    updateHud();
  } else {
    const paused = game.phase === 'paused';
    const won = game.phase === 'victory';
    const moreTracks = game.level + 1 < STAGES.length;
    byId('end-track').textContent = trackName(game.level);
    byId('end-heading').textContent = paused ? 'Paused' : won ? 'Track cleared' : 'Track failed';
    byId('results').hidden = paused;
    primaryAction = paused ? 'resume' : won && moreTracks ? 'next_level' : 'restart';
    primary.textContent = paused ? 'Resume' : won && moreTracks ? 'Next track' : 'Play again';
    retry.hidden = primaryAction === 'restart';
    if (!paused) {
      const old = records[game.level];
      const newBest = won && (!Number.isFinite(old?.score) || game.score > old.score);
      if (newBest) {
        records[game.level] = { score: game.score, rank: game.rank };
        try {
          sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(records));
        } catch {
          // Keep the best score for the current visit when storage is unavailable.
        }
      }
      byId('rank').textContent = game.rank;
      byId('result-note').textContent = game.fullCombo ? 'Full combo' : newBest ? 'New personal best' : won ? '' : 'Reach ' + Math.round(RULES.clearAccuracy * 100) + '% to clear';
      byId('final-score').textContent = game.score.toLocaleString('en-US');
      byId('final-accuracy').textContent = (game.accuracy * 100).toFixed(1) + '%';
      byId('final-combo').textContent = String(game.bestCombo);
      byId('breakdown').textContent = game.perfect + ' Perfect / ' + game.good + ' Good / ' + game.miss + ' Miss';
    }
  }
}

function updateHud() {
  setText(score, String(game.score).padStart(6, '0'));
  setText(accuracy, Math.round(game.accuracy * 100) + '%');
  progress.style.transform = 'scaleX(' + game.progress.toFixed(4) + ')';
}

for (let i = 0; i < STAGES.length; i++) stageSelect.add(new Option(trackName(i), i + 1));
stageSelect.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(stageSelect.value) }));
previous.addEventListener('click', () => sendAction({ type: 'select_stage', level: game.level }));
next.addEventListener('click', () => sendAction({ type: 'select_stage', level: game.level + 2 }));
play.addEventListener('click', () => sendAction('start'));
pause.addEventListener('click', () => sendAction('pause'));
primary.addEventListener('click', () => sendAction(primaryAction));
retry.addEventListener('click', () => sendAction('restart'));
byId('menu').addEventListener('click', () => sendAction('menu'));

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || game.phase !== 'playing') return;
  const bounds = canvas.getBoundingClientRect();
  const lane = renderer.laneAt(event.clientX - bounds.left, event.clientY - bounds.top);
  if (lane < 0) return;
  event.preventDefault();
  sendAction({ type: 'tap', lane });
});

window.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
  if (event.key === 'Escape' && sendAction(game.phase === 'paused' ? 'resume' : 'pause')) {
    event.preventDefault();
    return;
  }
  const lane = LANES.findIndex(entry => event.code === 'Key' + entry.key);
  if (lane !== -1 && sendAction({ type: 'tap', lane })) event.preventDefault();
});
window.addEventListener('blur', () => sendAction('pause'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

showScreen();
let lastFrame = performance.now();
function frame(now) {
  const dt = clamp((now - lastFrame) / 1000, 0, 0.05);
  lastFrame = now;
  if (game.phase === 'playing') {
    // Chart time stays aligned to the beat after a dropped frame.
    game.update(elapsed(now));
    if (game.phase === 'playing') {
      audio.schedule(game.time, game.stage, game.chart);
      updateHud();
    } else {
      audio.stop();
      showScreen(primary);
    }
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('music-rhythm-beat');
