import { bootstrapGameSdk } from './sdk.js';
import { MISSIONS, RULES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { CityView } from './renderer.js';
import { WatchAudio } from './audio.js';

const byId = id => document.getElementById(id);
const root = byId('game');
const canvas = byId('world');
const title = byId('title-screen');
const hud = byId('hud');
const overlay = byId('overlay');
const scope = byId('scope');
const scanner = byId('scanner');
const sound = new WatchAudio();
const game = new Game();

let city;
let pointer = null;
let noticeUntil = 0;
let nextOverlayAt = 0;
let shownState = '';
let lastHUD = '';
let lastTime = 0;
let visualTime = 0;
let overlayAction = 'resume';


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

function setText(id, value) {
  const element = byId(id);
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function announce(text, duration = 2.6) {
  setText('notice', text);
  noticeUntil = visualTime + duration;
}

function positionAim(x, y) {
  if (!city || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  city.aim.x = Math.min(.95, Math.max(.05, x));
  city.aim.y = Math.min(.85, Math.max(.22, y));
  scope.style.left = city.aim.x * 100 + '%';
  scope.style.top = city.aim.y * 100 + '%';
  return true;
}

function cancelAim() {
  // Clear the capture owner before releasing it because lostpointercapture can fire immediately.
  const captured = pointer;
  pointer = null;
  if (captured !== null && canvas.hasPointerCapture(captured)) canvas.releasePointerCapture(captured);
  if (city) city.aiming = false;
  scope.dataset.zoom = 'false';
}

function startMission() {
  nextOverlayAt = 0;
  cancelAim();
  city.showMission(game);
  positionAim(.5, .54);
  sound.play('start');
  announce(game.mission.boss ? 'Scan the crowd. The UFO shields need repeat hits.' : 'Use the scanner to reveal disguised aliens.', 3.7);
  drawHUD();
  city.draw(game, visualTime, 0);
}

function fire() {
  if (game.state !== 'playing' || game.cooldown > 0) return false;
  const hit = city.pick(game);
  const result = game.fire(hit.id, hit.zone);
  if (!result) return false;
  sound.play('shot');
  city.feedback(result);
  if (result.kind === 'headshot' || result.kind === 'stun' || result.kind === 'bossDown') sound.play('clean');
  if (result.kind === 'civilian' || result.kind === 'shielded') sound.play('warning');
  if (result.kind === 'civilian') announce('Civilian hit. Look for green faces.');
  if (result.kind === 'shielded') announce('Disguise shield. Switch on the scanner.');
  if (game.state === 'victory' || game.state === 'gameover') {
    nextOverlayAt = visualTime + (game.state === 'victory' ? .6 : .34);
    if (game.state === 'victory') sound.play('victory');
  }
  drawHUD();
  return true;
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  const type = input?.type ?? input?.action;
  if (!type) return false;
  if (type === 'mute') {
    sound.unlock();
    sound.setMuted(!sound.muted);
    drawHUD();
    return true;
  }
  if (!city) return false;
  switch (type) {
    case 'start':
      if (game.state !== 'title') return false;
      sound.unlock();
      game.select(input.level === undefined ? game.index : Number(input.level) - 1);
      game.start();
      startMission();
      return true;
    case 'restart':
      sound.unlock();
      game.start();
      startMission();
      return true;
    case 'next_level':
      if (!game.nextLevel()) return false;
      startMission();
      return true;
    case 'pause':
      if (!game.pause()) return false;
      cancelAim();
      drawHUD();
      return true;
    case 'resume':
      if (!game.resume()) return false;
      drawHUD();
      return true;
    case 'title':
      cancelAim();
      game.state = 'title';
      game.scanner = false;
      city.showTitle(game.mission.district);
      drawHUD();
      return true;
    case 'select_stage':
      if (!game.select(Number(input.level) - 1)) return false;
      city.setDistrict(game.mission.district);
      drawHUD();
      return true;
    case 'mode':
      if (game.state !== 'title') return false;
      game.mode = game.training ? 'campaign' : 'training';
      drawHUD();
      return true;
    case 'scanner':
    case 'scan':
    case 'toggle_scanner':
      if (!game.toggleScanner()) return false;
      sound.unlock();
      sound.play(game.scanner ? 'scanOn' : 'scanOff');
      announce(game.scanner ? 'Scanner on. Green faces are hostile.' : 'Scanner off.');
      drawHUD();
      city.draw(game, visualTime, 0);
      return true;
    case 'aim':
      return game.state === 'playing' && positionAim(input.x, input.y);
    case 'shoot':
    case 'fire':
      if (game.state !== 'playing') return false;
      sound.unlock();
      positionAim(input.x, input.y);
      return fire();
    default:
      return false;
  }
}

function drawHUD() {
  const stats = game.stats();
  const waitingForResult = visualTime < nextOverlayAt;
  const displayState = waitingForResult && ['victory', 'gameover'].includes(game.state) ? 'playing' : game.state;
  if (visualTime > noticeUntil) setText('notice', '');
  const nextHUD = [displayState, sound.muted, stats.level, stats.score, stats.remaining, stats.time,
    stats.scanner, stats.ammo, stats.trust, stats.training].join('/');
  if (nextHUD === lastHUD) return;
  lastHUD = nextHUD;
  root.dataset.state = displayState;
  root.dataset.scan = String(game.scanner);
  title.hidden = displayState !== 'title';
  hud.hidden = !title.hidden;
  const hasOverlay = displayState !== 'title' && displayState !== 'playing';
  overlay.hidden = !hasOverlay;
  hud.inert = displayState !== 'playing';
  byId('pause').disabled = displayState !== 'playing';
  scanner.setAttribute('aria-pressed', String(game.scanner));
  byId('mute').setAttribute('aria-pressed', String(sound.muted));
  setText('mute', sound.muted ? 'Sound off' : 'Sound on');
  setText('scanner-state', game.scanner ? 'On' : 'Off');
  setText('mission-number', 'MISSION ' + String(stats.level).padStart(2, '0') + ' / ' + MISSIONS.length);
  setText('mission-name', game.mission.name);
  setText('targets', stats.remaining);
  setText('score', stats.score.toLocaleString('en-US'));
  setText('ammo', game.training ? '∞' : stats.ammo);
  setText('trust', game.training ? '∞' : stats.trust + ' / ' + RULES.trust);
  setText('time', game.training ? '∞' : Math.floor(stats.time / 60) + ':' + String(stats.time % 60).padStart(2, '0'));
  setText('stage-label', String(stats.level).padStart(2, '0') + ' / ' + MISSIONS.length);
  setText('mode', game.training ? 'Training' : 'Campaign');

  if (shownState !== displayState) {
    const old = shownState;
    shownState = displayState;
    if (hasOverlay) showOverlay();
    else if (old && displayState === 'title') byId('play').focus({ preventScroll: true });
  }
}

function showOverlay() {
  const complete = game.index === MISSIONS.length - 1;
  const score = game.score.toLocaleString('en-US');
  const states = {
    paused: ['ON HOLD', 'Mission paused', game.mission.name + ' is waiting.', 'Resume', 'resume'],
    victory: complete
      ? ['CAMPAIGN COMPLETE', 'City secured', score + ' points. The district is clear.', 'Back to title', 'title']
      : ['MISSION COMPLETE', 'Sector secured', score + ' points · Next up: ' + MISSIONS[game.index + 1]?.name, 'Next mission', 'next_level'],
    gameover: ['MISSION FAILED', game.reason, score + ' points. Ready for another patrol?', 'Try again', 'restart'],
  };
  const [label, heading, detail, button, action] = states[game.state];
  overlayAction = action;
  setText('overlay-label', label);
  setText('overlay-title', heading);
  setText('overlay-detail', detail);
  setText('overlay-primary', button);
  byId('restart').hidden = action === 'restart';
  byId('home').hidden = action === 'title';
  byId('overlay-primary').focus({ preventScroll: true });
}

function onPointer(event) {
  const bounds = canvas.getBoundingClientRect();
  positionAim((event.clientX - bounds.left) / bounds.width, (event.clientY - bounds.top) / bounds.height);
}

function wireInput() {
  const actions = { play: 'start', scanner: 'scanner', pause: 'pause', mute: 'mute', restart: 'restart', home: 'title', mode: 'mode' };
  for (const [id, action] of Object.entries(actions)) byId(id).addEventListener('click', () => sendAction(action));
  byId('overlay-primary').addEventListener('click', () => sendAction(overlayAction));
  const cycleStage = delta => sendAction({ type: 'select_stage', level: (game.index + delta + MISSIONS.length) % MISSIONS.length + 1 });
  byId('stage-prev').addEventListener('click', () => cycleStage(-1));
  byId('stage-next').addEventListener('click', () => cycleStage(1));

  canvas.addEventListener('pointerdown', event => {
    if (game.state !== 'playing' || pointer !== null || event.button !== 0) return;
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
    onPointer(event);
    city.aiming = true;
    scope.dataset.zoom = 'true';
    sound.unlock();
  });
  canvas.addEventListener('pointermove', event => {
    if (event.pointerId === pointer) onPointer(event);
  });
  canvas.addEventListener('pointerup', event => {
    if (event.pointerId !== pointer) return;
    onPointer(event);
    fire();
    cancelAim();
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, event => {
      if (event.pointerId === pointer) cancelAim();
    });
  }

  window.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.code === 'Escape' && !event.repeat) sendAction(game.state === 'paused' ? 'resume' : 'pause');
    if (game.state !== 'playing') return;
    if (event.code === 'KeyS' && !event.repeat) sendAction('scanner');
    if (event.code === 'Space' && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault();
      if (!event.repeat) sendAction('fire');
    }
    const motion = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.code];
    if (motion) {
      event.preventDefault();
      const [dx, dy] = motion;
      positionAim(city.aim.x + dx * .023, city.aim.y + dy * .018);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && game.state === 'playing') sendAction('pause');
  });
}

function tick(now) {
  const dt = lastTime ? Math.min(RULES.maxFrameTime, (now - lastTime) / 1000) : 0;
  lastTime = now;
  visualTime += dt;
  game.update(dt);
  city.draw(game, visualTime, dt);
  drawHUD();
  requestAnimationFrame(tick);
}

try {
  city = new CityView(canvas, byId('effects'));
  city.showTitle(game.mission.district);
  wireInput();
  drawHUD();
  requestAnimationFrame(tick);
} catch (error) {
  console.error(error);
  title.hidden = true;
  overlay.hidden = false;
  setText('overlay-label', 'DISPLAY UNAVAILABLE');
  setText('overlay-title', '3D could not start');
  setText('overlay-detail', 'Enable WebGL in your browser and reload the game.');
  setText('overlay-primary', 'Reload');
  byId('overlay-primary').addEventListener('click', () => location.reload());
  byId('restart').hidden = true;
  byId('home').hidden = true;
}
bootstrapGameSdk('alien-sniper-3d');
