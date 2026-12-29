import { bootstrapGameSdk } from './sdk.js';
import { COLORS, RULES, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { createAudio } from './audio.js';
import { createRenderer } from './renderer.js';

const PLAYER = 'player-1';
const MAX_STEP = 0.035;
const number = new Intl.NumberFormat('en-US');
const stageNumber = (index) => String(index + 1).padStart(2, '0');
const locale = (value) => number.format(value);
const movement = { ArrowLeft: -1, a: -1, ArrowRight: 1, d: 1 };

export function boot(THREE) {
  const game = new Game();
  const audio = createAudio();
  let view;
  let previous = null;
  let shownPhase = '';
  let shownLevel = -1;
  let resultAge = 0;
  let drag = null;
  const element = (id) => document.getElementById(id);
  const titleScreen = element('title-screen');
  const canvas = element('world');
  const hud = element('hud');
  const duel = element('duel');
  const runHint = element('run-hint');
  const endScreen = element('end-screen');
  const stageSelect = element('stage-select');
  const prevStage = element('prev-stage');
  const nextStage = element('next-stage');
  const pause = element('pause');
  const resultPrimary = element('result-primary');
  const retry = element('retry');
  const score = element('score');
  const mass = element('mass');
  const colorName = element('color-name');
  const progress = element('progress');
  const guardMeter = element('guard-health');
  const guardValue = element('guard-value');
  const rivalMeter = element('rival-health');
  const rivalValue = element('rival-value');
  const write = (node, value) => {
    value = String(value);
    if (node.textContent !== value) node.textContent = value;
  };
  const fill = (node, value) => {
    value = String(value);
    if (node.style.getPropertyValue('--fill') !== value) node.style.setProperty('--fill', value);
  };

  function getState() {
    const { phase, player } = game;
    return {
      selfId: PLAYER,
      players: { [PLAYER]: { connected: true, x: player.x, z: player.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  function getStats() {
    return {
      tick: game.tick, score: game.score, level: game.level + 1, mass: game.player.mass,
      combo: game.combo, bestCombo: game.bestCombo, collected: game.collected,
      walls: game.walls, bossHealth: game.bossHealth, guard: game.guard,
      progress: game.player.z / game.finish, bossFight: Number(game.section === 'boss'),
    };
  }

  function sendAction(action, input) {
    if (typeof action === 'string') return game.action(action, input);
    if (!action || typeof action !== 'object') return false;
    return game.action(action.type, action.value ?? action.x ?? action.level);
  }

  window.__omGame = {
    getState,
    getStats,
    sendAction,
    runSelfTests,
  };

  function act(type, value) {
    audio.unlock();
    return sendAction(type, value);
  }

  STAGES.forEach((stage, index) => {
    stageSelect.add(new Option(stageNumber(index) + ' · ' + stage.name, String(index)));
  });
  prevStage.addEventListener('click', () => act('select_level', game.level - 1));
  nextStage.addEventListener('click', () => act('select_level', game.level + 1));
  stageSelect.addEventListener('change', () => act('select_level', Number(stageSelect.value)));
  element('play').addEventListener('click', () => act('start'));
  pause.addEventListener('click', () => act('pause'));
  element('punch').addEventListener('click', () => act('tap'));
  resultPrimary.addEventListener('click', () => {
    if (game.phase === 'paused') act('resume');
    if (game.phase === 'loss') act('restart');
    if (game.phase === 'win') act(game.level < STAGES.length - 1 ? 'next_level' : 'menu');
  });
  retry.addEventListener('click', () => act('restart'));
  element('menu').addEventListener('click', () => act('menu'));
  element('sound').addEventListener('click', (event) => {
    const muted = audio.toggle();
    event.currentTarget.setAttribute('aria-pressed', String(muted));
    event.currentTarget.setAttribute('aria-label', muted ? 'Unmute audio' : 'Mute audio');
  });

  canvas.addEventListener('pointerdown', (event) => {
    if (game.phase !== 'playing' || event.button !== 0) return;
    if (game.section === 'boss') {
      act('tap');
      return;
    }
    if (drag) return;
    drag = { id: event.pointerId, start: event.clientX, target: game.player.target / RULES.steerRange };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (drag?.id !== event.pointerId) return;
    act('steer', drag.target + (event.clientX - drag.start) / (canvas.clientWidth * 0.37));
  });
  canvas.addEventListener('lostpointercapture', (event) => {
    if (drag?.id === event.pointerId) drag = null;
  });
  document.addEventListener('keydown', (event) => {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (event.target instanceof HTMLSelectElement) return;
    if (key === 'Escape' || key === 'p') {
      if (event.repeat) return;
      if (game.phase === 'playing') act('pause');
      else if (game.phase === 'paused') act('resume');
      return;
    }
    if (key in movement && game.phase === 'playing') {
      event.preventDefault();
      act(movement[key] < 0 ? 'left' : 'right');
    }
    if ((key === ' ' || key === 'Enter') && !(event.target instanceof HTMLButtonElement)) {
      if (game.phase === 'ready' || game.section === 'boss' && game.phase === 'playing') {
        event.preventDefault();
        if (!event.repeat) act(game.phase === 'ready' ? 'start' : 'tap');
      }
    }
  });
  document.addEventListener('visibilitychange', () => {
    previous = null;
    if (document.hidden) game.action('pause');
  });

  function updateUi(dt) {
    const { phase, level } = game;
    const end = phase === 'win' || phase === 'loss';
    const active = phase === 'playing';
    const paused = phase === 'paused';
    if (shownLevel !== level) {
      shownLevel = level;
      stageSelect.value = String(level);
      write(element('stage-name'), game.stage.name);
      write(element('stage-number'), 'STAGE ' + stageNumber(level) + ' / ' + STAGES.length);
      write(element('run-stage'), 'STAGE ' + stageNumber(level) + ' · ' + game.stage.name.toUpperCase());
      prevStage.disabled = level === 0;
      nextStage.disabled = level === STAGES.length - 1;
    }
    if (shownPhase !== phase) {
      shownPhase = phase;
      resultAge = 0;
      if (!active) drag = null;
      if (end || paused) {
        const win = phase === 'win';
        write(element('result-stage'), 'STAGE ' + stageNumber(level) + ' · ' + game.stage.name.toUpperCase());
        write(element('result-title'), paused ? 'PAUSED' : win ? 'KNOCKOUT!' : 'RUN ENDED');
        write(element('result-detail'), paused ? 'Pick up where you left off.' : win
          ? 'Rival defeated.' : game.section === 'boss' ? 'The rival broke your guard.' : 'You ran out of mass.');
        write(element('final-score'), locale(game.score));
        write(element('final-chain'), game.bestCombo + '×');
        write(element('final-walls'), game.walls);
        write(resultPrimary, paused ? 'RESUME' : win ? (level < STAGES.length - 1 ? 'NEXT STAGE' : 'STAGE SELECT') : 'TRY AGAIN');
        element('result-stats').hidden = paused;
        retry.hidden = phase === 'loss';
        element('menu').hidden = win && level === STAGES.length - 1;
      }
    }
    if (end) resultAge += dt;
    titleScreen.hidden = phase !== 'ready';
    pause.hidden = !active;
    hud.hidden = phase === 'ready';
    duel.hidden = !active || game.section !== 'boss';
    runHint.hidden = !active || game.time > 3.1 || game.section === 'boss';
    endScreen.hidden = !paused && !(end && resultAge >= (phase === 'win' ? 0.62 : 0.24));
    if (phase === 'ready') return;
    write(score, locale(game.score));
    write(mass, 'MASS ' + Math.ceil(game.player.mass));
    const tone = COLORS[game.player.color];
    if (colorName.textContent !== tone.name.toUpperCase()) {
      write(colorName, tone.name.toUpperCase());
      colorName.style.setProperty('--current-color', '#' + tone.hex.toString(16).padStart(6, '0'));
    }
    fill(progress, game.player.z / game.finish);
    if (game.section === 'boss') {
      const rival = game.bossHealth / game.stage.armor;
      fill(rivalMeter, rival);
      fill(guardMeter, game.guard / 100);
      write(rivalValue, Math.ceil(rival * 100) + '%');
      write(guardValue, Math.ceil(game.guard) + '%');
    }
  }

  try {
    view = createRenderer(THREE, canvas, document.querySelector('.game'));
    view.resize();
    new ResizeObserver(view.resize).observe(canvas);
  } catch (error) {
    element('render-error').hidden = false;
    console.error('The 3D renderer could not start', error);
  }

  function loop(now) {
    const dt = previous === null ? 0 : Math.min(MAX_STEP, Math.max(0, (now - previous) / 1000));
    previous = now;
    game.update(dt);
    const events = game.events.splice(0);
    audio.frame(game, events);
    view?.frame(game, dt, events);
    updateUi(dt);
    requestAnimationFrame(loop);
  }

  updateUi(0);
  requestAnimationFrame(loop);
}
bootstrapGameSdk('giant-rush-3d');
