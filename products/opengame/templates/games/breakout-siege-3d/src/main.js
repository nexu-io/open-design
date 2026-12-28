import { bootstrapGameSdk } from './sdk.js';
import { PLAYER, WAVES, WEAPONS, ZONES } from './config.js';
import { SiegeGame, clamp, runSelfTests } from './game.js';
import { Battlefield } from './renderer.js';
import { SiegeAudio } from './audio.js';

const MOVEMENT_KEYS = {
  KeyW: [0, -1], ArrowUp: [0, -1],
  KeyS: [0, 1], ArrowDown: [0, 1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0],
  KeyD: [1, 0], ArrowRight: [1, 0],
};

const DIRECTION_ACTIONS = {
  up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD',
  move_up: 'KeyW', move_down: 'KeyS', move_left: 'KeyA', move_right: 'KeyD',
};

const UPGRADE_PATHS = {
  spread: 'm4 12 9-7m-9 7h15m-15 0 9 7m0-14h4m2 7-3-3m3 3-3 3m-3 4h4',
  rapid: 'm13 2-8 12h6l-1 8 9-12h-7z',
  drone: 'm12 3 9 5v8l-9 5-9-5V8zm0 5 4 2v4l-4 2-4-2v-4z',
  blast: 'm12 2 1.8 6.3 5.7-3.8-2.7 6.1 6.2 1.4-6.2 1.4 2.7 6.1-5.7-3.8L12 22l-1.8-6.3-5.7 3.8 2.7-6.1L1 12l6.2-1.4-2.7-6.1 5.7 3.8z',
  shield: 'M12 2 4 5v6c0 5 3 8 8 11 5-3 8-6 8-11V5zm-3 10 2 2 4-4',
};

function upgradeIcon(mark, namespace) {
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(namespace, 'path');
  path.setAttribute('d', UPGRADE_PATHS[mark]);
  svg.append(path);
  return svg;
}

export function boot(THREE) {
  const game = new SiegeGame();
  const audio = new SiegeAudio();
  const get = (id) => document.getElementById(id);
  const svgNamespace = get('play').querySelector('svg').namespaceURI;
  const canvas = get('battlefield');
  const joystick = get('joystick');
  const thumb = joystick.querySelector('i');
  const zones = get('zones');
  const briefing = get('briefing');
  const upgrades = get('upgrades');
  const primary = get('continue');
  const secondary = get('secondary-action');
  const dash = get('dash');
  const dashLabel = dash.querySelector('span');
  const mute = get('mute');
  const waveNotice = get('wave-notice');
  const healthFill = get('health-fill');
  const healthBar = healthFill.parentElement;
  const keys = new Set();
  const bridgeKeys = new Set();
  const bridgeMovement = { x: 0, z: 0 };
  const pointerMovement = { x: 0, z: 0 };
  let pointer = null;
  let renderer;
  let noticeTime = 0;
  let paintedState = '';
  let paintedZone = -1;
  let primaryAction = '';
  let secondaryAction = '';

  const hudFields = Object.fromEntries(
    ['zone', 'wave', 'health', 'score', 'weapon', 'progress'].map((field) => [field, get('hud-' + field)]),
  );
  const setText = (element, value) => {
    if (element.textContent !== value) element.textContent = value;
  };

  function movement() {
    let x = pointerMovement.x + bridgeMovement.x;
    let z = pointerMovement.z + bridgeMovement.z;
    for (const code of new Set([...keys, ...bridgeKeys])) {
      const [dx, dz] = MOVEMENT_KEYS[code];
      x += dx;
      z += dz;
    }
    const length = Math.max(1, Math.hypot(x, z));
    return { x: x / length, z: z / length };
  }

  function releasePointer() {
    const id = pointer?.id;
    pointer = null;
    pointerMovement.x = pointerMovement.z = 0;
    joystick.classList.remove('active');
    if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }

  function resetInput() {
    keys.clear();
    bridgeKeys.clear();
    bridgeMovement.x = bridgeMovement.z = 0;
    releasePointer();
  }

  function bindPointer() {
    canvas.addEventListener('pointerdown', (event) => {
      if (game.state !== 'playing' || pointer || event.button !== 0) return;
      event.preventDefault();
      audio.unlock();
      canvas.setPointerCapture(event.pointerId);
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
      joystick.style.left = event.clientX + 'px';
      joystick.style.top = event.clientY + 'px';
      thumb.style.transform = '';
      joystick.classList.add('active');
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!pointer || event.pointerId !== pointer.id) return;
      const x = event.clientX - pointer.x;
      const z = event.clientY - pointer.y;
      const length = Math.hypot(x, z);
      const radius = 34;
      const speed = clamp((length - 3) / (radius - 3), 0, 1);
      pointerMovement.x = length ? x / length * speed : 0;
      pointerMovement.z = length ? z / length * speed : 0;
      thumb.style.transform = 'translate(' + pointerMovement.x * radius + 'px,' + pointerMovement.z * radius + 'px)';
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      canvas.addEventListener(type, (event) => {
        if (pointer?.id === event.pointerId) releasePointer();
      });
    }
  }

  function setMuted(value) {
    audio.setMuted(value);
    if (!value) audio.unlock();
    mute.setAttribute('aria-pressed', String(value));
    mute.setAttribute('aria-label', value ? 'Unmute' : 'Mute');
    mute.title = value ? 'Unmute' : 'Mute';
    return true;
  }

  function resetPresentation() {
    resetInput();
    renderer?.clearTransient();
    waveNotice.classList.remove('active');
    noticeTime = 0;
  }

  function sendAction(action) {
    const payload = typeof action === 'string' ? { type: action } : action;
    if (!payload || typeof payload !== 'object') return false;
    const type = payload.type ?? payload.action;
    let applied;
    switch (type) {
      case 'start':
        if (game.state !== 'title') return false;
        applied = game.start();
        resetPresentation();
        break;
      case 'restart':
        applied = game.start();
        resetPresentation();
        break;
      case 'title':
        applied = game.title();
        resetPresentation();
        break;
      case 'select_zone':
        applied = game.selectZone(payload.zone ?? payload.index);
        break;
      case 'pause':
        applied = game.pause();
        if (applied) resetInput();
        break;
      case 'resume':
        applied = game.resume();
        break;
      case 'next_level':
      case 'upgrade':
        applied = game.nextLevel(payload.upgrade ?? payload.id);
        break;
      case 'move':
        if (game.state !== 'playing') return false;
        bridgeMovement.x = Number.isFinite(payload.x) ? clamp(payload.x, -1, 1) : 0;
        const z = payload.z ?? payload.y;
        bridgeMovement.z = Number.isFinite(z) ? clamp(z, -1, 1) : 0;
        return true;
      case 'stop':
      case 'stop_move':
        bridgeKeys.clear();
        bridgeMovement.x = bridgeMovement.z = 0;
        return true;
      case 'dash':
      case 'dodge': {
        const current = movement();
        const x = Number.isFinite(payload.x) ? payload.x : current.x;
        const z = payload.z ?? payload.y;
        return game.dodge(x, Number.isFinite(z) ? z : current.z);
      }
      case 'mute':
        return setMuted(typeof payload.muted === 'boolean' ? payload.muted : !audio.muted);
      case 'unmute':
        return setMuted(false);
      default: {
        const code = Object.hasOwn(DIRECTION_ACTIONS, type) ? DIRECTION_ACTIONS[type] : undefined;
        if (!code || game.state !== 'playing') return false;
        if (payload.pressed === false) bridgeKeys.delete(code);
        else bridgeKeys.add(code);
        return true;
      }
    }
    if (applied) paintHUD();
    return Boolean(applied);
  }

  
let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = {
    getState: () => __omStateObj(game.state),
    getStats: () => ({ ...(game.stats()), tick: ++__omTick }),
    sendAction,
    runSelfTests,
  };

  function activate(action) {
    audio.unlock();
    if (sendAction(action)) audio.play({ type: 'menu' });
  }

  const zoneButtons = ZONES.map((zone, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'zone';
    button.append(zone.name);
    const label = document.createElement('small');
    label.textContent = zone.label;
    button.append(label);
    button.addEventListener('click', () => activate({ type: 'select_zone', zone: index }));
    zones.append(button);
    return button;
  });

  function setBriefing(kicker, heading, detail) {
    setText(get('brief-kicker').querySelector('span'), kicker);
    setText(get('brief-title'), heading);
    setText(get('brief-detail'), detail);
  }

  function paintBriefing() {
    const { state, wave, offers, score, kills } = game;
    const selection = state === 'victory' && offers.length > 0;
    upgrades.replaceChildren();
    upgrades.hidden = !selection;
    get('brief-actions').hidden = selection;
    if (selection) {
      setBriefing('WAVE ' + (wave + 1) + ' SECURED', 'Wave clear', 'Choose one upgrade for the next wave.');
      for (const offer of offers) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'upgrade';
        const copy = document.createElement('span');
        const name = document.createElement('strong');
        const detail = document.createElement('small');
        name.textContent = offer.name;
        detail.textContent = offer.detail;
        copy.append(name, detail);
        button.append(upgradeIcon(offer.mark, svgNamespace), copy);
        button.addEventListener('click', () => activate({ type: 'upgrade', id: offer.id }));
        upgrades.append(button);
      }
      upgrades.firstElementChild?.focus({ preventScroll: true });
      return;
    }

    if (state === 'paused') {
      setBriefing('OPERATION ON HOLD', 'Paused', 'Drag or WASD to move. Space to dodge.');
      primaryAction = 'resume';
      secondaryAction = 'restart';
      setText(primary, 'RESUME');
      setText(secondary, 'Restart operation');
    } else {
      const won = state === 'victory';
      const result = score.toLocaleString('en-US') + ' score · ' + kills + ' eliminations';
      setBriefing(won ? 'ALL WAVES SECURED' : 'OPERATION FAILED', won ? 'Siege broken' : 'Squad down',
        won ? result : 'Reached wave ' + (wave + 1) + ' · ' + result);
      primaryAction = 'restart';
      secondaryAction = 'title';
      setText(primary, 'PLAY AGAIN');
      setText(secondary, 'Battle zones');
    }
    primary.focus({ preventScroll: true });
  }

  function paintHUD() {
    const { state, player, wave, zone, xp, score } = game;
    const isTitle = state === 'title';
    const playing = state === 'playing';
    const showBriefing = !isTitle && !playing;
    if (paintedState !== state) {
      paintedState = state;
      get('title-screen').hidden = !isTitle;
      get('hud').hidden = isTitle;
      get('pause').hidden = !playing;
      get('loadout').hidden = isTitle;
      dash.hidden = !playing;
      briefing.hidden = !showBriefing;
      if (showBriefing) {
        resetInput();
        waveNotice.classList.remove('active');
        paintBriefing();
      }
    }
    if (paintedZone !== zone) {
      paintedZone = zone;
      zoneButtons.forEach((button, index) => button.setAttribute('aria-pressed', String(index === zone)));
    }
    if (isTitle) return;

    const health = Math.ceil(player.hp);
    const percent = 100 * health / PLAYER.hp;
    if (healthBar.getAttribute('aria-valuenow') !== String(health)) {
      healthBar.setAttribute('aria-valuenow', String(health));
      healthFill.style.width = percent + '%';
      healthBar.classList.toggle('low', percent <= 30);
    }
    setText(hudFields.zone, ZONES[zone].name);
    setText(hudFields.wave, 'Wave ' + (wave + 1) + ' / ' + WAVES.length);
    setText(hudFields.health, 'HP ' + health + (player.shield ? ' +' + player.shield : ''));
    setText(hudFields.score, score.toLocaleString('en-US'));
    setText(hudFields.weapon, WEAPONS[player.weapon].name);
    setText(hudFields.progress, xp + ' XP · ' + (game.enemies.length + game.queue.length) + ' left');
    dash.disabled = player.dash > 0;
    setText(dashLabel, dash.disabled ? player.dash.toFixed(1) + 's' : 'DODGE');
  }

  function handleEvents(events, dt) {
    for (const event of events) {
      audio.play(event);
      if (event.type !== 'wave') continue;
      setText(waveNotice.querySelector('span'), 'WAVE ' + (game.wave + 1) + ' / ' + WAVES.length);
      setText(waveNotice.querySelector('strong'), event.name);
      noticeTime = 1.65;
    }
    noticeTime = Math.max(0, noticeTime - dt);
    waveNotice.classList.toggle('active', noticeTime > 0 && game.state === 'playing');
  }

  window.addEventListener('keydown', (event) => {
    if (Object.hasOwn(MOVEMENT_KEYS, event.code) && game.state === 'playing') {
      event.preventDefault();
      keys.add(event.code);
      audio.unlock();
    } else if (event.code === 'Space' && game.state === 'playing' && !event.target.closest?.('button')) {
      event.preventDefault();
      if (!event.repeat) activate('dash');
    } else if (!event.repeat && ['Escape', 'KeyP'].includes(event.code) && ['playing', 'paused'].includes(game.state)) {
      event.preventDefault();
      activate(game.state === 'playing' ? 'pause' : 'resume');
    }
  });
  window.addEventListener('keyup', (event) => keys.delete(event.code));
  window.addEventListener('blur', resetInput);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && game.state === 'playing') sendAction('pause');
  });

  get('play').addEventListener('click', () => activate('start'));
  get('pause').addEventListener('click', () => activate('pause'));
  primary.addEventListener('click', () => activate(primaryAction));
  secondary.addEventListener('click', () => activate(secondaryAction));
  mute.addEventListener('click', () => activate('mute'));
  dash.addEventListener('click', () => activate('dash'));
  bindPointer();
  paintHUD();

  try {
    renderer = new Battlefield(THREE, canvas, get('popups'));
    new ResizeObserver(() => renderer.resize()).observe(canvas);
  } catch (error) {
    get('render-error').hidden = false;
    console.error('Battlefield rendering is unavailable.', error);
  }

  let previous = performance.now();
  function frame(now) {
    const dt = clamp((now - previous) / 1000, 0, 0.05);
    previous = now;
    const input = movement();
    const steps = Math.max(1, Math.ceil(dt * 60));
    for (let step = 0; step < steps; step++) game.update(dt / steps, input);
    const events = game.events.splice(0);
    handleEvents(events, dt);
    paintHUD();
    renderer?.draw(game, game.state === 'paused' ? 0 : dt, events);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
bootstrapGameSdk('breakout-siege-3d');
