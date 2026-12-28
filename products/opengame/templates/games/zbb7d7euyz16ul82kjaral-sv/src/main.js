import { bootstrapGameSdk } from './sdk.js';
import { FIELD, STAGES, stageNumber } from './config.js';
import { StackingGame, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { StackAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const arcade = byId('arcade');
const canvas = byId('field');
const stageSelect = byId('stage');
const previous = byId('previous');
const following = byId('following');
const play = byId('play');
const pause = byId('pause');
const sound = byId('sound');
const hud = byId('hud');
const score = byId('score');
const stageName = byId('stage-name');
const layers = byId('layers');
const progress = byId('progress');
const combo = byId('combo');
const runTip = byId('run-tip');
const titleScreen = byId('title-screen');
const resultPanel = byId('result-panel');
const resultStage = byId('result-stage');
const resultTitle = byId('result-title');
const resultDetail = byId('result-detail');
const resultAction = byId('result-action');
const backdropStatus = byId('backdrop-status');
const game = new StackingGame();
const audio = new StackAudio();
const backdrop = new Image();
const renderer = new Renderer(canvas, backdrop);
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

window.__omGame = {
  getState() {
    const piece = game.moving ?? game.top;
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: piece ? piece.x + piece.width / 2 : 0, z: game.count } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score,
      level: game.stageIndex + 1,
      tick: game.tick,
      layers: game.count,
      target: game.stage.layers,
      combo: game.combo,
      perfects: game.perfects,
      bestCombo: game.streak,
      width: game.top?.width ?? game.stage.width,
      elapsed: game.elapsed,
    };
  },
  sendAction(action) { dispatch(action); },
  runSelfTests,
};

STAGES.forEach((stage, index) => {
  stageSelect.add(new Option(`${stageNumber(index)} · ${stage.name}`, index));
});

function updateHUD() {
  const title = game.phase === 'title';
  const playing = game.phase === 'playing';
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const result = !playing && !title;
  const final = game.stageIndex === STAGES.length - 1;
  arcade.dataset.phase = game.phase;
  titleScreen.hidden = !title;
  hud.hidden = title;
  pause.hidden = !playing;
  runTip.hidden = !playing || game.count > 1;
  stageSelect.value = game.stageIndex;
  previous.disabled = game.stageIndex === 0;
  following.disabled = final;

  score.textContent = game.score.toLocaleString('en-US');
  stageName.textContent = game.stage.name;
  layers.textContent = `${game.count} / ${game.stage.layers} layers`;
  progress.style.transform = `scaleX(${game.count / game.stage.layers})`;
  combo.hidden = game.combo < 2;
  combo.textContent = `${game.combo}× COMBO`;

  resultPanel.hidden = !result;
  if (result) {
    resultStage.textContent = `STAGE ${stageNumber(game.stageIndex)} · ${game.stage.name}`;
    resultTitle.textContent = paused ? 'Paused' : won ? (final ? 'Summit reached' : 'Stage cleared') : 'Stack lost';
    resultDetail.textContent = paused
      ? 'Your stack is right where you left it.'
      : `${score.textContent} points · ${game.count} of ${game.stage.layers} layers`;
    resultAction.textContent = paused ? 'RESUME' : won && !final ? 'NEXT STAGE' : 'PLAY AGAIN';
  }
}

function dispatch(action) {
  const lastPhase = game.phase;
  const nextRun = action === 'restart' || (action === 'next_level' && lastPhase === 'victory'
    && game.stageIndex < STAGES.length - 1) || (lastPhase === 'title' && ['start', 'tap'].includes(action));
  const focused = document.activeElement;
  const event = game.action(action);
  if (event) {
    renderer.impact(event);
    audio.play(event.kind, event.combo);
    if (game.phase === 'victory') audio.play('win');
  }
  if (nextRun || (action === 'title' && lastPhase !== 'title')) renderer.reset();
  if (nextRun) audio.play('start');
  if (event || nextRun || lastPhase !== game.phase) updateHUD();
  if (lastPhase !== game.phase) {
    if (!resultPanel.hidden) resultAction.focus({ preventScroll: true });
    else if (game.phase === 'title') play.focus({ preventScroll: true });
    else if (focused instanceof HTMLElement && focused.hidden) focused.blur();
  }
}

function select(index) {
  game.select(index);
  updateHUD();
}

const gesture = (action) => {
  audio.unlock();
  dispatch(action);
};

stageSelect.addEventListener('change', () => select(Number(stageSelect.value)));
previous.addEventListener('click', () => select(game.stageIndex - 1));
following.addEventListener('click', () => select(game.stageIndex + 1));
play.addEventListener('click', () => gesture('start'));
canvas.addEventListener('pointerdown', (event) => {
  if (event.isPrimary && event.button === 0) gesture('tap');
});
pause.addEventListener('click', () => gesture('pause'));
sound.addEventListener('click', () => {
  const enabled = audio.toggle();
  sound.textContent = enabled ? 'Sound on' : 'Sound off';
  sound.setAttribute('aria-pressed', String(enabled));
});
resultAction.addEventListener('click', () => {
  if (game.phase === 'paused') gesture('resume');
  else if (game.phase === 'victory' && game.stageIndex < STAGES.length - 1) gesture('next_level');
  else gesture('restart');
});
byId('stage-menu').addEventListener('click', () => dispatch('title'));

window.addEventListener('keydown', (event) => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (game.phase === 'playing' || game.phase === 'paused') {
      event.preventDefault();
      gesture(game.phase === 'playing' ? 'pause' : 'resume');
    }
    return;
  }
  if (event.code !== 'Space' && event.code !== 'Enter') return;
  if (event.target.closest?.('button, select')) return;
  event.preventDefault();
  if (game.phase === 'title' || game.phase === 'playing') gesture('tap');
});

let lastTime;
function frame(time) {
  const dt = lastTime === undefined ? 0 : Math.min(FIELD.maxFrame, Math.max(0, (time - lastTime) / 1000));
  lastTime = time;
  game.update(dt);
  renderer.update(game, dt);
  renderer.draw(game);
  requestAnimationFrame(frame);
}

const backdropTimeout = setTimeout(fallback, 3200);
function fallback() {
  clearTimeout(backdropTimeout);
  backdropStatus.textContent = 'Backdrop unavailable · using gradient';
  setTimeout(() => { backdropStatus.hidden = true; }, 2400);
}
backdrop.addEventListener('load', () => {
  clearTimeout(backdropTimeout);
  backdropStatus.hidden = true;
});
backdrop.addEventListener('error', fallback);
backdrop.src = './assets/bg.jpg';

updateHUD();
requestAnimationFrame(frame);
bootstrapGameSdk('zbb7d7euyz16ul82kjaral-sv');
