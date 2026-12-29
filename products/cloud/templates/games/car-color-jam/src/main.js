import { bootstrapGameSdk } from './sdk.js';
import { DIRECTIONS, PALETTE, RULES, STAGES } from './config.js';
import { advance, blockerFor, createGame, dispatch, nextStage, runSelfTests } from './game.js';
import { createAudio } from './audio.js';
import { createRenderer } from './renderer.js';

export function mount(THREE) {
  const element = id => document.getElementById(id);
  const root = element('game');
  const canvas = element('scene');
  const intro = element('intro');
  const stageSelect = element('stage-select');
  const hud = element('hud');
  const modal = element('modal');
  const modalAction = element('modal-action');
  const vehicleAccess = element('vehicle-access');
  const tip = element('tip');
  const audio = createAudio();
  const tally = new Intl.NumberFormat('en-US');
  let game = createGame();
  let renderer;
  let last = 0;
  let message = '';
  let messageTime = 0;
  let shownPhase;
  let previousFocus;
  let modalCommand = '';
  let displayedQueue = -1;
  let vehicleButtons = [];

  window.__omGame = {
    getState() {
      return {
        selfId: 'player-1',
        players: { 'player-1': { connected: true, x: game.x, z: game.z } },
        phase: game.phase,
        result: game.result,
      };
    },
    getStats() {
      return {
        level: game.level + 1, stageCount: STAGES.length, score: game.score,
        tick: game.tick, moves: game.moves, boarded: game.boarded, departed: game.departed,
        remaining: game.stage.queue.length - game.queueIndex,
        freeBays: game.bays.filter(id => id === null).length,
        combo: game.combo, bestCombo: game.bestCombo, busy: Number(Boolean(game.step)),
      };
    },
    sendAction,
    runSelfTests,
  };

  function load(level, phase) {
    if (!renderer || !Number.isInteger(level) || !STAGES[level]) return false;
    game = createGame(level, phase);
    last = 0;
    stageSelect.value = String(level);
    displayedQueue = -1;
    message = '';
    messageTime = 0;
    renderer.rebuild(game);
    element('level-label').textContent = `STAGE ${String(level + 1).padStart(2, '0')} / ${STAGES.length}`;
    element('level-name').textContent = game.stage.name;
    vehicleButtons = game.vehicles.map(vehicle => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = vehicleName(vehicle);
      button.addEventListener('click', () => sendAction({ type: 'dispatch', id: vehicle.id }));
      return button;
    });
    vehicleAccess.replaceChildren(...vehicleButtons);
    updatePhase();
    updateHud();
    renderer.render(game, 0);
    return true;
  }

  // Stage numbers sent by the host are one-based. Vehicle IDs are zero-based.
  function sendAction(action) {
    const request = typeof action === 'string' ? { type: action } : action;
    switch (request?.type) {
      case 'start': return load(request.level === undefined ? game.level : request.level - 1, 'playing');
      case 'restart': return load(game.level, 'playing');
      case 'stage_select': return load(request.level === undefined ? game.level : request.level - 1, 'ready');
      case 'next_level': {
        const next = nextStage(game);
        return next !== null && load(next, 'playing');
      }
      case 'pause':
        if (game.phase !== 'playing') return false;
        game.phase = 'paused';
        updatePhase();
        return true;
      case 'resume':
        if (game.phase !== 'paused') return false;
        game.phase = 'playing';
        last = 0;
        updatePhase();
        return true;
      case 'tap':
      case 'dispatch':
      case 'tap_vehicle': {
        if (game.phase !== 'playing' || game.step) return false;
        let id = request.vehicleId ?? request.id;
        if (id === undefined && Number.isFinite(request.x) && Number.isFinite(request.z)) {
          id = game.vehicles.find(v => v.status === 'lot' && Math.abs(v.x - request.x) <= .55 &&
            Math.abs(v.z - request.z) <= .72)?.id;
        }
        if (id === undefined && request.type === 'dispatch') {
          const color = game.stage.queue[game.queueIndex];
          const open = game.vehicles.filter(v => v.status === 'lot' && !blockerFor(game, v));
          id = (open.find(v => v.color === color) ?? open[0])?.id;
        }
        if (!Number.isInteger(id)) return false;
        const accepted = dispatch(game, id);
        flushEvents();
        updateHud();
        return accepted;
      }
      default: return false;
    }
  }

  function vehicleName(vehicle) {
    return `${PALETTE[vehicle.color].name} ${vehicle.seats > RULES.carSeats ? 'bus' : 'car'} facing ${DIRECTIONS[vehicle.direction].name}`;
  }

  function updateHud() {
    if (game.phase === 'ready') return;
    const queue = element('queue');
    const remaining = game.stage.queue.length - game.queueIndex;
    if (displayedQueue !== game.queueIndex) {
      displayedQueue = game.queueIndex;
      const upcoming = game.stage.queue.slice(game.queueIndex, game.queueIndex + RULES.queuePreview);
      queue.replaceChildren(...upcoming.map((color, index) => {
        const rider = document.createElement('div');
        const { name, mark, paint } = PALETTE[color];
        const glyph = document.createElement('span');
        glyph.textContent = mark;
        rider.className = 'passenger';
        rider.title = index === 0 ? `Next to board · ${name}` : name;
        rider.style.setProperty('--rider', `#${paint.toString(16).padStart(6, '0')}`);
        rider.append(glyph);
        return rider;
      }));
      queue.setAttribute('aria-label', `Passenger queue: ${upcoming.map(color => PALETTE[color].name).join(', ')}`);
    }
    element('remaining').textContent = `${remaining} waiting`;
    element('score').textContent = tally.format(game.score);
    element('riders').textContent = `${game.boarded} / ${game.stage.queue.length}`;
    element('bays').textContent = `${game.bays.filter(id => id === null).length} / ${game.stage.bays}`;
    const lead = PALETTE[game.stage.queue[game.queueIndex]];
    tip.textContent = message || (game.step ? 'Boarding in progress' : lead
      ? `Next up ${lead.mark} ${lead.name} · Follow the roof arrows` : 'All passengers aboard');
    for (const vehicle of game.vehicles) {
      const button = vehicleButtons[vehicle.id];
      if (vehicle.status !== 'lot' && document.activeElement === button) {
        vehicleButtons.find((_, i) => game.vehicles[i].status === 'lot')?.focus();
      }
      button.hidden = vehicle.status !== 'lot';
    }
  }

  function updatePhase() {
    if (shownPhase === game.phase) return;
    const prior = shownPhase;
    shownPhase = game.phase;
    root.dataset.phase = game.phase;
    intro.hidden = game.phase !== 'ready';
    hud.hidden = game.phase === 'ready';
    const showModal = ['paused', 'win', 'loss'].includes(game.phase);
    const wasModal = !modal.hidden;
    hud.inert = showModal;
    canvas.inert = showModal;
    modal.hidden = !showModal;
    if (!showModal) {
      if (game.phase === 'ready' && prior) stageSelect.focus({ preventScroll: true });
      if (game.phase === 'playing' && (wasModal || prior === 'ready')) {
        const focus = wasModal && previousFocus?.isConnected && hud.contains(previousFocus) ? previousFocus : canvas;
        focus.focus({ preventScroll: true });
      }
      return;
    }
    if (!wasModal) previousFocus = document.activeElement;
    const canAdvance = nextStage(game) !== null;
    const paused = game.phase === 'paused';
    const won = game.phase === 'win';
    element('modal-label').textContent = paused ? game.stage.name : `STAGE ${game.level + 1} / ${STAGES.length}`;
    element('modal-title').textContent = paused ? 'On a break' : won
      ? (canAdvance ? 'Clear lot!' : 'Route complete!') : 'Bays are full';
    element('modal-copy').textContent = paused ? 'Your vehicles are right where you left them.' : won
      ? `${game.boarded} riders on board · ${tally.format(game.score)} points`
      : 'Dispatch a vehicle for the rider at the front of the queue to keep your bays moving.';
    modalAction.textContent = paused ? 'RESUME' : won ? (canAdvance ? 'NEXT STAGE' : 'STAGE SELECT') : 'TRY AGAIN';
    modalCommand = paused ? 'resume' : won ? (canAdvance ? 'next_level' : 'stage_select') : 'restart';
    element('retry').hidden = modalCommand === 'restart';
    element('menu').hidden = modalCommand === 'stage_select';
    modalAction.focus({ preventScroll: true });
  }

  function flushEvents() {
    for (const event of game.events.splice(0)) {
      renderer.event(game, event);
      audio.event(event, game.vehicles[event.id]);
      if (event.type === 'blocked') {
        message = event.blocker === undefined ? 'All boarding bays are occupied' :
          `Blocked by the ${vehicleName(game.vehicles[event.blocker]).split(' facing')[0].toLowerCase()}`;
        messageTime = 1.35;
      }
    }
  }

  function frame(now) {
    const dt = last ? Math.min(.05, Math.max(0, (now - last) / 1000)) : 0;
    last = now;
    const queueBefore = game.queueIndex;
    const stepBefore = game.step;
    advance(game, dt);
    const hadEvents = game.events.length > 0;
    flushEvents();
    if (messageTime > 0 && game.phase !== 'paused') {
      messageTime -= dt;
      if (messageTime <= 0) {
        message = '';
        updateHud();
      }
    }
    if (hadEvents || queueBefore !== game.queueIndex || stepBefore !== game.step) updateHud();
    updatePhase();
    renderer.render(game, dt);
    requestAnimationFrame(frame);
  }

  try {
    renderer = createRenderer(THREE, canvas, element('effects'));
  } catch (error) {
    console.error(error);
    intro.querySelector('.tagline').textContent = '3D graphics are unavailable. Open in a WebGL-enabled browser.';
    element('start').disabled = true;
    return;
  }
  stageSelect.replaceChildren(...STAGES.map((stage, index) => new Option(
    `${String(index + 1).padStart(2, '0')} · ${stage.name}`, index,
  )));
  new ResizeObserver(() => renderer.size()).observe(root);
  renderer.size();
  canvas.tabIndex = -1;
  load(0, 'ready');
  stageSelect.addEventListener('change', () => load(Number(stageSelect.value), 'ready'));
  element('start').addEventListener('click', () => { audio.unlock(); sendAction('start'); });
  element('pause').addEventListener('click', () => sendAction('pause'));
  element('retry').addEventListener('click', () => sendAction('restart'));
  element('menu').addEventListener('click', () => sendAction('stage_select'));
  modalAction.addEventListener('click', () => sendAction(modalCommand));
  canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing' || game.step) return;
    const id = renderer.pick(event.clientX, event.clientY, game);
    if (id === undefined) return;
    event.preventDefault();
    audio.unlock();
    sendAction({ type: 'tap', id });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) sendAction('pause');
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
      event.preventDefault();
      sendAction(game.phase === 'playing' ? 'pause' : 'resume');
    }
    if (event.key === 'Tab' && !modal.hidden) {
      const buttons = [...modal.querySelectorAll('button:not([hidden])')];
      const boundary = event.shiftKey ? buttons[0] : buttons.at(-1);
      if (document.activeElement === boundary) {
        event.preventDefault();
        (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
      }
    }
  });
  requestAnimationFrame(frame);
}
bootstrapGameSdk('car-color-jam');
