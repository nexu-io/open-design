import { bootstrapGameSdk } from './sdk.js';
import { FIELD, LEVELS, MODES, PULSE } from './config.js';
import { RelayGame, makeBoard, traceShot } from './game.js';
import { RelayRenderer } from './renderer.js';
import { RelayAudio } from './audio.js';

const byId = id => document.getElementById(id);
const host = byId('game');
const canvas = byId('arena');
const hud = byId('hud');
const stageReadout = byId('hud-stage');
const ammoReadout = byId('hud-ammo');
const scoreReadout = byId('hud-score');
const titlePanel = byId('title-panel');
const stageChoice = byId('stage-choice');
const modeChoice = byId('mode-choice');
const play = byId('play');
const hint = byId('hint');
const sound = byId('sound');
const pause = byId('pause');
const overlay = byId('overlay');
const resultKicker = byId('result-kicker');
const resultTitle = byId('result-title');
const resultDetail = byId('result-detail');
const continueButton = byId('continue');
const back = byId('back');
const announcement = byId('announcement');

const game = new RelayGame();
const audio = new RelayAudio();
const renderer = new RelayRenderer(canvas);
const arrows = new Set();
const aimKeys = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
let pointer = null;
let lastTime = null;
let previousPhase = null;
let continueAction = '';

function stageNumber(index) {
  return String(index + 1).padStart(2, '0');
}

function reportState() {
  const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
  const phase = phases[game.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.board.x, z: 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function dispatch(action) {
  const payload = typeof action === 'string' ? { type: action } : action;
  const type = payload?.type ?? payload?.action;
  let accepted;
  switch (type) {
    case 'start': accepted = game.start(); break;
    case 'restart': accepted = game.restart(); break;
    case 'pause': accepted = game.pause(); break;
    case 'resume': accepted = game.resume(); break;
    case 'next_level': accepted = game.next(); break;
    case 'title': accepted = game.title(); break;
    case 'select_level': accepted = Number.isInteger(payload.level) && game.select(payload.level - 1); break;
    case 'set_mode': accepted = game.setMode(payload.mode); break;
    case 'aim':
      return typeof payload.angle === 'number' ? game.setAngle(payload.angle) : game.aimAt(payload.x, payload.y);
    case 'aim_left': return game.setAngle(game.angle - 0.055);
    case 'aim_right': return game.setAngle(game.angle + 0.055);
    case 'shoot':
    case 'fire':
      if (typeof payload.angle === 'number') game.setAngle(payload.angle);
      else if (Number.isFinite(payload.x) && Number.isFinite(payload.y)) game.aimAt(payload.x, payload.y);
      return game.fire();
    default: return false;
  }
  if (accepted && ['start', 'restart', 'next_level', 'title', 'select_level'].includes(type)) renderer.clear();
  if (accepted) syncHud();
  return accepted;
}

window.__omGame = {
  getState: reportState,
  getStats: () => ({
    score: game.score, level: game.level + 1, stages: LEVELS.length, ammo: game.ammo,
    targets: game.remaining, combo: game.combo, tick: game.tick,
  }),
  sendAction: dispatch,
  runSelfTests,
};

function syncHud() {
  const { phase } = game;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const modal = !title && !playing;
  host.dataset.phase = phase;
  titlePanel.hidden = !title;
  hud.hidden = title;
  hint.hidden = title;
  pause.hidden = !playing;
  overlay.hidden = !modal;
  sound.inert = modal;
  stageReadout.textContent = stageNumber(game.level) + ' / ' + LEVELS.length;
  ammoReadout.textContent = game.ammo;
  scoreReadout.textContent = game.score.toLocaleString('en');
  hint.textContent = LEVELS[game.level].hint;
  stageChoice.value = String(game.level + 1);
  modeChoice.value = game.mode;

  if (phase === previousPhase) return;
  pointer = null;
  arrows.clear();
  if (title && previousPhase !== null) play.focus({ preventScroll: true });
  if (playing) canvas.focus({ preventScroll: true });
  if (modal) {
    const paused = phase === 'paused';
    const cleared = phase === 'victory';
    const final = cleared && game.level === LEVELS.length - 1;
    resultKicker.textContent = paused ? 'Intermission' : 'Stage ' + stageNumber(game.level);
    resultTitle.textContent = paused ? 'Paused' : final ? 'Relay complete' : cleared ? 'Stage clear' : 'Out of pulses';
    resultDetail.textContent = paused ? LEVELS[game.level].name
      : cleared ? game.score.toLocaleString('en') + ' points'
        : game.remaining + (game.remaining === 1 ? ' core remains.' : ' cores remain.');
    continueAction = paused ? 'resume' : final ? 'title' : cleared ? 'next_level' : 'restart';
    continueButton.textContent = paused ? 'Resume' : final ? 'Back to stages' : cleared ? 'Next stage' : 'Try again';
    back.hidden = final;
    continueButton.focus({ preventScroll: true });
  }
  previousPhase = phase;
}

function togglePause() {
  return game.phase === 'paused' ? dispatch('resume') : dispatch('pause');
}

function aimPointer(event) {
  const rect = canvas.getBoundingClientRect();
  game.aimAt((event.clientX - rect.left) * FIELD.width / rect.width,
    (event.clientY - rect.top) * FIELD.height / rect.height);
}

function bindInputs() {
  canvas.addEventListener('pointerdown', event => {
    if (game.phase !== 'playing' || pointer !== null || event.button !== 0) return;
    audio.unlock();
    canvas.focus({ preventScroll: true });
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
    aimPointer(event);
  });
  canvas.addEventListener('pointermove', event => {
    if (pointer === event.pointerId || (pointer === null && event.pointerType === 'mouse' && game.phase === 'playing')) {
      aimPointer(event);
    }
  });
  canvas.addEventListener('pointerup', event => {
    if (pointer !== event.pointerId) return;
    pointer = null;
    aimPointer(event);
    game.fire();
  });
  for (const kind of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(kind, event => { if (pointer === event.pointerId) pointer = null; });
  }

  window.addEventListener('keydown', event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === 'Escape' && !event.repeat && togglePause()) {
      event.preventDefault();
      return;
    }
    if (event.key === 'Tab' && !overlay.hidden) {
      event.preventDefault();
      const onPrimary = document.activeElement === continueButton;
      (onPrimary && !back.hidden ? back : continueButton).focus();
      return;
    }
    if (game.phase !== 'playing' || event.target instanceof HTMLButtonElement || event.target instanceof HTMLSelectElement) return;
    if (Object.hasOwn(aimKeys, event.key)) {
      event.preventDefault();
      arrows.add(event.key);
    } else if (event.code === 'Space' || event.key === 'Enter') {
      event.preventDefault();
      if (event.repeat) return;
      audio.unlock();
      game.fire();
    }
  });
  window.addEventListener('keyup', event => arrows.delete(event.key));
  window.addEventListener('blur', () => arrows.clear());
  document.addEventListener('visibilitychange', () => {
    lastTime = null;
    if (document.hidden) dispatch('pause');
  });

  stageChoice.addEventListener('change', () => dispatch({ type: 'select_level', level: Number(stageChoice.value) }));
  modeChoice.addEventListener('change', () => dispatch({ type: 'set_mode', mode: modeChoice.value }));
  play.addEventListener('click', () => { audio.unlock(); dispatch('start'); });
  pause.addEventListener('click', () => dispatch('pause'));
  continueButton.addEventListener('click', () => { audio.unlock(); dispatch(continueAction); });
  back.addEventListener('click', () => dispatch('title'));
  sound.addEventListener('click', () => {
    audio.setMuted(!audio.muted);
    if (!audio.muted) audio.unlock();
    sound.textContent = audio.muted ? 'Sound off' : 'Sound on';
    sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
    sound.setAttribute('aria-pressed', String(audio.muted));
    if (game.phase === 'playing') canvas.focus({ preventScroll: true });
  });
}

function frame(now) {
  const dt = lastTime === null ? 0 : Math.min(0.034, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  const phase = game.phase;
  const direction = Number(arrows.has('ArrowDown') || arrows.has('ArrowRight'))
    - Number(arrows.has('ArrowUp') || arrows.has('ArrowLeft'));
  if (direction) game.setAngle(game.angle + direction * PULSE.aimSpeed * dt);
  game.update(dt);
  for (const event of game.events) {
    renderer.event(event);
    audio.play(event);
    if (event.kind === 'hit') announcement.textContent = event.points + ' points. ' + game.remaining + ' cores left.';
  }
  if (phase !== game.phase || game.events.length) syncHud();
  game.events.length = 0;
  if (game.phase !== 'paused') renderer.update(dt);
  renderer.draw(game);
  requestAnimationFrame(frame);
}

function runSelfTests() {
  const tests = {
    'Stage data': () => LEVELS.length >= 8 && LEVELS.length <= 12
      && LEVELS.every(level => level.targets.length && level.shots > 0),
    'Direct hit': () => {
      const board = makeBoard(0);
      const target = board.targets[0];
      const angle = Math.atan2(target.y - board.y, target.x - board.x);
      return traceShot(board, angle).events.some(event => event.target === target && event.kind === 'hit' && !event.banks);
    },
    'Bank shield': () => {
      const board = { x: 300, y: 300, walls: [], targets: [{ x: 700, y: 300, id: 0, radius: 20, active: true, bank: 1 }] };
      const kinds = traceShot(board, 0).events.map(event => event.kind);
      return kinds[0] === 'blocked' && kinds[1] === 'bounce' && kinds[2] === 'hit';
    },
    'Stage solutions': () => LEVELS.every((level, index) => {
      const board = makeBoard(index);
      const hits = new Set();
      for (let i = 0; i < 1440; i++) {
        const path = traceShot(board, i * Math.PI / 720);
        const mask = [...path.hitIds].reduce((sum, id) => sum | (1 << id), 0);
        if (mask) hits.add(mask);
      }
      let reachable = new Set([0]);
      for (let i = 0; i < level.shots; i++) {
        const next = new Set(reachable);
        for (const covered of reachable) for (const mask of hits) next.add(covered | mask);
        reachable = next;
      }
      return reachable.has((1 << level.targets.length) - 1);
    }),
    'Simulation clock': () => {
      const test = new RelayGame();
      test.update(0.016);
      test.start();
      test.update(0.016);
      test.pause();
      test.update(0.016);
      test.resume();
      test.update(0.016);
      return test.tick === 2;
    },
    'Restart and advance': () => {
      const test = new RelayGame();
      test.start();
      for (const target of test.board.targets) {
        if (!target.active) continue;
        test.aimAt(target.x, target.y);
        test.fire();
        for (let i = 0; i < 240 && (test.pulse || test.settle > 0); i++) test.update(1 / 60);
      }
      const score = test.score;
      if (test.phase !== 'victory' || score < 100 || !test.next() || test.level !== 1) return false;
      test.fire();
      test.restart();
      return test.score === score && test.ammo === LEVELS[1].shots && test.pulse === null;
    },
    'Loss on empty magazine': () => {
      const test = new RelayGame();
      test.start();
      test.ammo = 1;
      test.setAngle(Math.PI);
      test.fire();
      for (let i = 0; i < 240 && test.phase === 'playing'; i++) test.update(1 / 60);
      return test.phase === 'gameover' && test.ammo === 0 && test.remaining > 0;
    },
  };
  return Object.fromEntries(Object.entries(tests).map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? 'Passed on isolated test state.' : 'Expected condition was not reached.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}

canvas.tabIndex = -1;
LEVELS.forEach((level, i) => stageChoice.add(new Option(stageNumber(i) + ' · ' + level.name, String(i + 1))));
for (const [id, mode] of Object.entries(MODES)) modeChoice.add(new Option(mode.label, id));
bindInputs();
new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
syncHud();
renderer.draw(game);
requestAnimationFrame(frame);
bootstrapGameSdk('mr-shoot');
