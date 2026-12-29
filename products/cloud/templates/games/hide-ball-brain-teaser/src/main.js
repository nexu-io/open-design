import { bootstrapGameSdk } from './sdk.js';
import { RULES, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { LabAudio } from './audio.js';

const byId = id => document.getElementById(id);
const surface = byId('game');
const field = byId('field');
const stage = byId('stage');
const onward = byId('continue');
const sound = byId('sound');
const play = byId('play');
const pause = byId('pause');
const titlePanel = surface.querySelector('.title');
const hud = surface.querySelector('.hud');
const prompt = surface.querySelector('.prompt');
const scrim = surface.querySelector('.scrim');
const lives = byId('lives');
const game = new Game();
const audio = new LabAudio();
const renderer = new Renderer(field);

let previousView = '';
let resultAction = '';
let pointer = null;
let hover = -1;
let elapsed = 0;
let lastFrame = null;

function getState() {
  const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[game.phase] ?? game.phase;
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    score: game.score, level: game.stage + 1, combo: game.combo,
    lives: game.lives, found: game.found, tick: game.tick,
  };
}

function dispatch(action) {
  const type = typeof action === 'string' ? action : action?.type;
  if (!game.action(action)) return false;
  if (['start', 'restart', 'next_level', 'title', 'select'].includes(type)) {
    renderer.resetEffects();
    hover = -1;
    pointer = null;
  }
  renderHud();
  return true;
}

window.__omGame = Object.freeze({ getState, state: getState, getStats, sendAction: dispatch, runSelfTests });

for (let i = 0; i < STAGES.length; i++) {
  stage.add(new Option(String(i + 1).padStart(2, '0') + ' · ' + STAGES[i].name, i));
}

function promptCopy() {
  switch (game.step) {
    case 'peek': return ['OBSERVE', game.level.balls.length > 1 ? 'Remember both glowing balls' : 'Remember the glowing ball', 'The capsules are about to close.'];
    case 'hide':
    case 'shuffle': return ['TRACK', 'Follow the shuffle', 'Keep your eyes on the capsule positions.'];
    case 'guess': return ['CHOOSE', game.remaining > 1 ? 'Find both hidden balls' : 'Where is the ball?', 'Tap or swipe to a capsule.'];
    case 'reveal':
      if (!game.lastGuess.ball) return ['MISSED', game.lives ? 'Another chance' : 'Out of chances', game.lives ? 'Watch for a fresh shuffle.' : 'The glowing capsules show where the balls were hidden.'];
      return ['FOUND', game.remaining ? 'One more to find' : 'Signal recovered', game.combo > 1 ? 'Combo ×' + game.combo : 'Good tracking.'];
  }
}

function renderHud() {
  const { phase, step, score, stage: index, remaining, combo } = game;
  const view = [phase, step, index, score, game.lives, remaining, combo].join('|');
  if (view === previousView) return;
  previousView = view;

  const oldPhase = surface.dataset.phase;
  const isTitle = phase === 'title';
  const playing = phase === 'playing';
  const dialog = !isTitle && !playing;
  surface.dataset.phase = phase;
  titlePanel.hidden = !isTitle;
  hud.hidden = isTitle;
  prompt.hidden = !playing;
  pause.hidden = !playing;
  scrim.hidden = !dialog;
  sound.inert = dialog;
  stage.value = index;
  byId('stage-count').textContent = 'STAGE ' + String(index + 1).padStart(2, '0') + ' / ' + STAGES.length;
  byId('stage-name').textContent = game.level.name;
  byId('score').textContent = String(score).padStart(4, '0');
  lives.setAttribute('aria-label', game.lives + ' chances left');
  Array.from(lives.children).forEach((gem, i) => gem.classList.toggle('spent', i >= game.lives));
  field.style.cursor = playing && step === 'guess' ? 'pointer' : 'default';

  if (playing) {
    const [tag, line, hint] = promptCopy();
    byId('prompt-tag').textContent = tag;
    byId('prompt-text').textContent = line;
    byId('prompt-hint').textContent = hint;
    if (oldPhase !== phase) pause.focus({ preventScroll: true, focusVisible: false });
  }
  if (isTitle && oldPhase !== phase) play.focus({ preventScroll: true });
  if (!dialog) return;
  const final = index === STAGES.length - 1;
  const points = score.toLocaleString() + ' points';
  const copy = {
    paused: ['PAUSED', 'Take a breath.', 'Your place in the trial is saved until you resume.', 'RESUME', 'resume'],
    victory: ['SIGNAL RECOVERED', final ? 'Trial complete' : 'Stage cleared', points, final ? 'PLAY AGAIN' : 'NEXT STAGE', final ? 'restart' : 'next_level'],
    gameover: ['SIGNAL LOST', 'Out of chances', points, 'TRY AGAIN', 'restart'],
  }[phase];
  byId('result-tag').textContent = copy[0];
  byId('result-title').textContent = copy[1];
  byId('result-detail').textContent = copy[2];
  onward.textContent = copy[3];
  resultAction = copy[4];
  if (oldPhase !== phase) onward.focus({ preventScroll: true });
}

function gestureAction(action) {
  audio.unlock();
  return dispatch(action);
}

stage.addEventListener('change', () => dispatch({ type: 'select', stage: Number(stage.value) }));
play.addEventListener('click', () => gestureAction('start'));
pause.addEventListener('click', () => dispatch('pause'));
onward.addEventListener('click', () => gestureAction(resultAction === 'restart' && game.phase === 'victory' ?
  { type: 'restart', stage: 0 } : resultAction));
byId('stages').addEventListener('click', () => dispatch('title'));
sound.addEventListener('click', () => {
  audio.muted = !audio.muted;
  if (!audio.muted) audio.unlock();
  sound.textContent = audio.muted ? 'Sound off' : 'Sound on';
  sound.setAttribute('aria-pressed', String(!audio.muted));
});

function slotAt(event) {
  const bounds = field.getBoundingClientRect();
  return renderer.hitTest(event.clientX - bounds.x, event.clientY - bounds.y, game.level.cups);
}

field.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || game.step !== 'guess' || pointer || event.button !== 0) return;
  field.setPointerCapture(event.pointerId);
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
  hover = slotAt(event);
});
field.addEventListener('pointermove', event => {
  if (game.phase === 'playing' && game.step === 'guess') hover = slotAt(event);
});
field.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const type = Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 15 ? 'swipe' : 'tap';
  pointer = null;
  gestureAction({ type, slot: slotAt(event) });
});
field.addEventListener('pointerleave', () => { hover = -1; });
field.addEventListener('lostpointercapture', () => { pointer = null; });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    pointer = null;
    dispatch('pause');
  }
});
document.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.target === stage) return;
  let handled = false;
  if (event.key === 'Escape') handled = dispatch(game.phase === 'paused' ? 'resume' : 'pause');
  if (/^[1-5]$/.test(event.key)) handled = gestureAction({ type: 'choose', slot: Number(event.key) - 1 });
  if (handled) event.preventDefault();
});

function frame(now) {
  const dt = lastFrame === null ? 0 : Math.min(RULES.maxFrame, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  if (game.phase !== 'paused') elapsed += dt;
  game.update(dt);
  for (const event of game.events.splice(0)) {
    renderer.effect(event, game.level.cups);
    audio.play(event.type);
  }
  renderHud();
  renderer.draw(game, elapsed, dt, hover);
  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => renderer.resize());
renderer.resize();
renderHud();
renderer.draw(game, 0, 0, hover);
requestAnimationFrame(frame);
bootstrapGameSdk('hide-ball-brain-teaser');
