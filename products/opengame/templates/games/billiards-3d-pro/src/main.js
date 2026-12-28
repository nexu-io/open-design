import { bootstrapGameSdk } from './sdk.js';
import { clamp, COLORS, STAGES } from './config.js';
import { PoolGame, runSelfTests } from './game.js';
import { PoolRenderer } from './renderer.js';
import { PoolAudio } from './audio.js';

const previewBalls = [
  [0, -2.65, 0.66], [1, 0.75, -0.04], [8, 1.04, 0.12], [12, 1.04, -0.20],
  [3, 1.32, -0.35], [10, 1.32, -0.04], [5, 1.32, 0.28], [9, -1.27, -1.22],
  [2, 2.67, -1.36], [14, 3.53, 1.18], [7, -0.54, 1.33], [11, 2.94, 0.36],
].map(([number, x, z]) => ({ number, x, z, rollX: 0, rollZ: 0, status: 'live' }));

export function init(THREE) {
  const byId = (id) => document.getElementById(id);
  const game = new PoolGame();
  const audio = new PoolAudio();
  const club = byId('club');
  const canvas = byId('table');
  const power = byId('power');
  const overlay = byId('overlay');
  const primary = byId('overlay-primary');
  const menu = byId('title-screen');
  const hud = byId('match-hud');
  const shotDock = byId('shot-dock');
  const notice = byId('notice');
  let renderer;
  let selectedStage = 1;
  let selectedMode = 'tour';
  let displayedState = '';
  let displayedPower = -1;
  let displayedReady;
  let readoutKey = '';
  let rackKey = '';
  let overlayAction = '';
  let noticeTimer;
  let aimPointer = null;
  let powerPointer = null;
  let keyCharging = false;

  
let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = { getState: () => __omStateObj(game.state), getStats: () => ({ ...game.stats(), tick: ++__omTick }), sendAction, runSelfTests };

  function showNotice(message) {
    clearTimeout(noticeTimer);
    notice.hidden = false;
    notice.textContent = message;
    noticeTimer = setTimeout(() => { notice.hidden = true; }, 2500);
  }

  function cancelInput() {
    if (aimPointer !== null && canvas.hasPointerCapture(aimPointer)) canvas.releasePointerCapture(aimPointer);
    if (powerPointer !== null && power.hasPointerCapture(powerPointer)) power.releasePointerCapture(powerPointer);
    aimPointer = null;
    powerPointer = null;
    keyCharging = false;
    if (!game.pending) game.power = 0;
  }

  function selectStage(level, mode = selectedMode) {
    selectedStage = clamp(Math.floor(level), 1, STAGES.length);
    selectedMode = mode === 'classic' ? 'classic' : 'tour';
    game.choose(selectedStage, selectedMode);
    byId('tour-mode').setAttribute('aria-pressed', String(selectedMode === 'tour'));
    byId('classic-mode').setAttribute('aria-pressed', String(selectedMode === 'classic'));
    byId('stage-prev').disabled = selectedMode === 'classic' || selectedStage <= 1;
    byId('stage-next').disabled = selectedMode === 'classic' || selectedStage >= STAGES.length;
    byId('stage-choice').textContent = selectedMode === 'classic'
      ? 'Solo rack · 18 shots'
      : 'Stage ' + String(selectedStage).padStart(2, '0') + ' · ' + game.stage.name;
  }

  function sendAction(action) {
    const data = typeof action === 'string' ? { type: action } : action;
    if (!data || typeof data !== 'object') return false;
    const type = data.type ?? data.action;
    let changed = true;
    switch (type) {
      case 'start':
        cancelInput();
        if (Number.isFinite(data.level)) selectedStage = clamp(Math.floor(data.level), 1, STAGES.length);
        if (data.mode === 'tour' || data.mode === 'classic') selectedMode = data.mode;
        game.start(selectedStage, selectedMode);
        renderer?.clearEffects();
        break;
      case 'restart':
        cancelInput();
        if (game.state === 'title') game.start(selectedStage, selectedMode);
        else game.restart();
        renderer?.clearEffects();
        break;
      case 'pause':
        if (game.state !== 'playing') return false;
        cancelInput();
        game.state = 'paused';
        break;
      case 'resume':
        if (game.state !== 'paused') return false;
        game.state = 'playing';
        break;
      case 'next_level':
        changed = game.next();
        if (changed) {
          selectedStage = game.level;
          renderer?.clearEffects();
        }
        break;
      case 'title':
        cancelInput();
        game.state = 'title';
        game.score = 0;
        selectStage(selectedStage);
        renderer?.clearEffects();
        break;
      case 'select_stage':
        if (game.state !== 'title' || !Number.isFinite(data.level)) return false;
        selectStage(data.level);
        break;
      case 'select_mode':
        if (game.state !== 'title') return false;
        selectStage(selectedStage, data.mode);
        break;
      case 'aim':
        changed = game.aim(Number.isFinite(data.angle) ? data.angle : Math.atan2(data.z - game.cue.z, data.x - game.cue.x));
        break;
      case 'aim_left':
        changed = game.aim(game.angle - 0.038);
        break;
      case 'aim_right':
        changed = game.aim(game.angle + 0.038);
        break;
      case 'power':
        changed = game.charge(data.power);
        break;
      case 'shoot':
      case 'strike':
      case 'primary':
        if (game.state === 'title' && type === 'primary') return sendAction('start');
        changed = game.shoot(data.power ?? (game.power || 0.63));
        break;
      case 'mute': {
        const muted = typeof data.muted === 'boolean' ? data.muted : !audio.muted;
        audio.setMuted(muted);
        const button = byId('mute');
        const label = muted ? 'Unmute sound' : 'Mute sound';
        button.setAttribute('aria-pressed', String(muted));
        button.setAttribute('aria-label', label);
        button.title = label;
        break;
      }
      default:
        return false;
    }
    if (changed) syncHud();
    return changed;
  }

  function showOverlay(state) {
    const paused = state === 'paused';
    const won = state === 'victory';
    const final = game.level === STAGES.length || game.mode === 'classic';
    byId('overlay-title').textContent = paused ? 'Paused' : won ? (final ? 'Rack complete' : 'Stage clear') : 'Rack lost';
    byId('overlay-mark').textContent = paused ? 'Ⅱ' : '8';
    byId('overlay-copy').textContent = paused ? 'Pick up right where you left off.'
      : won ? game.score.toLocaleString('en-US') + ' points · ' + game.shots + (game.shots === 1 ? ' shot' : ' shots')
        : game.reason;
    overlayAction = paused ? 'resume' : won && !final ? 'next_level' : 'restart';
    primary.textContent = paused ? 'Resume' : won && !final ? 'Next stage' : 'Play again';
    byId('overlay-restart').hidden = overlayAction === 'restart';
    primary.focus({ preventScroll: true });
  }

  function syncHud() {
    const state = game.state;
    const title = state === 'title';
    if (state !== displayedState) {
      const previous = displayedState;
      displayedState = state;
      const dialogOpen = !title && state !== 'playing';
      club.dataset.state = state;
      menu.hidden = !title;
      hud.hidden = title;
      shotDock.hidden = title;
      byId('pause').hidden = title;
      byId('restart').hidden = title;
      overlay.hidden = !dialogOpen;
      for (const element of [byId('playfield'), byId('tools'), menu, hud, shotDock]) element.inert = dialogOpen;
      canvas.tabIndex = title ? -1 : 0;
      if (dialogOpen) showOverlay(state);
      else if (previous && state === 'playing') canvas.focus({ preventScroll: true });
      else if (previous && title) byId('play').focus({ preventScroll: true });
    }
    if (title) return;
    const group = game.group ? game.group[0].toUpperCase() + game.group.slice(1) : 'Open table';
    const hint = game.stage.match && game.group ? group + ' are yours. Save the 8 for last.' : game.stage.hint;
    const stats = game.stats();
    const key = [game.level, game.mode, game.stage.name, stats.score, stats.shotsLeft, group].join('|');
    if (key !== readoutKey) {
      readoutKey = key;
      byId('round-label').textContent = game.mode === 'classic' ? 'Solo pool' : 'Stage ' + game.level + ' / ' + STAGES.length;
      byId('round-name').textContent = game.stage.name;
      byId('round-hint').textContent = game.stage.eight && game.targets.length === 0 ? 'The table is open for the 8.' : hint;
      byId('score').textContent = stats.score.toLocaleString('en-US');
      byId('shots').textContent = stats.shotsLeft;
    }
    const rack = game.targets.map((ball) => ball.number);
    if (!rack.length && game.stage.eight && game.balls.some((ball) => ball.number === 8 && ball.status === 'live')) rack.push(8);
    const nextRack = rack.join(',');
    if (nextRack !== rackKey || !byId('rack-balls').childElementCount && rack.length) {
      rackKey = nextRack;
      byId('rack-balls').replaceChildren(...rack.map((number) => {
        const token = document.createElement('span');
        const label = document.createElement('b');
        token.className = number > 8 ? 'rack-ball stripe' : 'rack-ball';
        token.style.setProperty('--ball', COLORS[number]);
        label.textContent = number;
        token.append(label);
        return token;
      }));
    }
    if (game.ready !== displayedReady) {
      displayedReady = game.ready;
      power.disabled = !game.ready;
      byId('power-help').textContent = game.ready ? 'Drag right and release to shoot' : 'Wait for the balls to settle';
    }
    const percent = Math.round(game.power * 100);
    if (percent !== displayedPower) {
      displayedPower = percent;
      power.value = percent;
      power.style.setProperty('--power', percent + '%');
      byId('power-value').textContent = percent + '%';
    }
  }

  function clicked(action) {
    audio.unlock();
    audio.play({ type: 'select' });
    sendAction(action);
  }

  byId('play').addEventListener('click', () => clicked('start'));
  byId('mute').addEventListener('click', () => sendAction('mute'));
  byId('restart').addEventListener('click', () => clicked('restart'));
  byId('pause').addEventListener('click', () => clicked('pause'));
  byId('tour-mode').addEventListener('click', () => clicked({ type: 'select_mode', mode: 'tour' }));
  byId('classic-mode').addEventListener('click', () => clicked({ type: 'select_mode', mode: 'classic' }));
  byId('stage-prev').addEventListener('click', () => clicked({ type: 'select_stage', level: selectedStage - 1 }));
  byId('stage-next').addEventListener('click', () => clicked({ type: 'select_stage', level: selectedStage + 1 }));
  primary.addEventListener('click', () => clicked(overlayAction));
  byId('overlay-restart').addEventListener('click', () => clicked('restart'));
  byId('overlay-title-screen').addEventListener('click', () => clicked('title'));

  function pointerAim(event) {
    const point = renderer?.pointAt(event.clientX, event.clientY);
    if (!point || Math.hypot(point.x - game.cue.x, point.z - game.cue.z) < 0.2) return;
    sendAction({ type: 'aim', x: point.x, z: point.z });
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (!game.ready || event.button !== 0 || aimPointer !== null || powerPointer !== null) return;
    audio.unlock();
    aimPointer = event.pointerId;
    canvas.setPointerCapture(aimPointer);
    pointerAim(event);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerId === aimPointer) pointerAim(event);
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(name, (event) => {
      if (event.pointerId === aimPointer) aimPointer = null;
    });
  }

  function pointerPower(event) {
    const rect = power.getBoundingClientRect();
    sendAction({ type: 'power', power: (event.clientX - rect.left - 7) / (rect.width - 14) });
  }

  power.addEventListener('pointerdown', (event) => {
    if (!game.ready || event.button !== 0 || powerPointer !== null || aimPointer !== null) return;
    event.preventDefault();
    power.focus({ preventScroll: true });
    audio.unlock();
    powerPointer = event.pointerId;
    power.setPointerCapture(powerPointer);
    pointerPower(event);
  });
  power.addEventListener('pointermove', (event) => {
    if (event.pointerId === powerPointer) pointerPower(event);
  });
  power.addEventListener('pointerup', (event) => {
    if (event.pointerId !== powerPointer) return;
    powerPointer = null;
    pointerPower(event);
    if (!sendAction({ type: 'shoot', power: game.power })) sendAction({ type: 'power', power: 0 });
  });
  for (const name of ['pointercancel', 'lostpointercapture']) {
    power.addEventListener(name, (event) => {
      if (event.pointerId !== powerPointer) return;
      powerPointer = null;
      sendAction({ type: 'power', power: 0 });
    });
  }
  power.addEventListener('input', () => sendAction({ type: 'power', power: power.valueAsNumber / 100 }));

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Tab' && !overlay.hidden) {
      const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
      if (event.shiftKey && document.activeElement === buttons[0]) {
        event.preventDefault();
        buttons.at(-1).focus();
      } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
        event.preventDefault();
        buttons[0].focus();
      }
      return;
    }
    if (event.code === 'Escape' || (event.code === 'KeyP' && !event.repeat)) {
      if (game.state === 'playing' || game.state === 'paused') {
        event.preventDefault();
        clicked(game.state === 'paused' ? 'resume' : 'pause');
      }
      return;
    }
    if (!game.ready || event.target instanceof HTMLButtonElement) return;
    if (event.code === 'Space' && event.target !== power) {
      event.preventDefault();
      if (!event.repeat) {
        audio.unlock();
        keyCharging = true;
        sendAction({ type: 'power', power: 0.04 });
      }
    } else if (event.target !== power && ['ArrowLeft', 'ArrowRight'].includes(event.code)) {
      event.preventDefault();
      const amount = event.shiftKey ? 0.009 : 0.028;
      sendAction({ type: 'aim', angle: game.angle + (event.code === 'ArrowLeft' ? -amount : amount) });
    } else if (event.target === power && ['Enter', 'Space'].includes(event.code)) {
      event.preventDefault();
      audio.unlock();
      sendAction('shoot');
    }
  });
  window.addEventListener('keyup', (event) => {
    if (event.code !== 'Space' || !keyCharging) return;
    event.preventDefault();
    keyCharging = false;
    sendAction({ type: 'shoot', power: Math.max(game.power, 0.14) });
  });
  window.addEventListener('blur', () => {
    cancelInput();
    syncHud();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && game.state === 'playing') sendAction('pause');
  });

  selectStage(selectedStage);
  syncHud();
  try {
    renderer = new PoolRenderer(THREE, canvas, byId('table-popups'));
    new ResizeObserver(() => renderer.resize()).observe(canvas);
  } catch (error) {
    console.error(error);
    showNotice('The 3D table could not start. Check WebGL and reload.');
  }

  let last = performance.now();
  function frame(now) {
    const dt = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    if (keyCharging && game.ready) game.charge(game.power + dt * 0.78);
    game.update(dt);
    for (const event of game.events.splice(0)) {
      renderer?.effect(event);
      audio.play(event);
      if (event.type === 'scratch') showNotice('Scratch · one extra shot used');
      if (event.type === 'respot') showNotice('Bank required · ball respotted');
    }
    syncHud();
    renderer?.render(game, dt, previewBalls);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
bootstrapGameSdk('billiards-3d-pro');
