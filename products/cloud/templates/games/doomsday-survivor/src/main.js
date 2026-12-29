import { bootstrapGameSdk } from './sdk.js';
import { FIELD, STAGES, xpNeeded } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const $ = id => document.getElementById(id);
const view = Object.fromEntries([
  'field', 'title', 'stage', 'previous', 'following', 'briefing', 'play', 'hud',
  'mission', 'timer', 'score', 'kills', 'health', 'health-label', 'xp', 'level',
  'tools', 'pause', 'bomb', 'charges', 'mute', 'notice', 'overlay', 'dialog-title',
  'dialog-kicker', 'dialog-copy', 'choices', 'dialog-action', 'dialog-secondary'
].map(id => [id, $(id)]));

const game = createGame();
const s = game.state;
const audio = createAudio();
const pressed = new Set();
const fields = { ArrowUp: [0, -1], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowRight: [1, 0],
  KeyW: [0, -1], KeyA: [-1, 0], KeyS: [0, 1], KeyD: [1, 0] };
let stick = null;
let remote = null;
let noticeTime = 0;
let modalId = '';
let stageShown = -1;
let resultAction = 'resume';
let returnFocus;
let lastTime;
let clock = 0;

const phaseName = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

window.__omGame = {
  getState() {
    const phase = phaseName[s.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: s.player?.x ?? 0, z: s.player?.z ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null
    };
  },
  getStats() {
    return {
      score: s.score ?? 0, level: s.level ?? 1, tick: s.tick, stage: s.stage + 1,
      elapsed: s.elapsed ?? 0, kills: s.kills ?? 0, health: s.player?.hp ?? 0,
      bombs: s.bombs ?? 0
    };
  },
  sendAction: dispatch,
  runSelfTests
};

const renderer = createRenderer(view.field);

for (const [index, stage] of STAGES.entries()) {
  const option = document.createElement('option');
  option.value = index;
  option.textContent = String(index + 1).padStart(2, '0') + '  /  ' + stage.name;
  view.stage.append(option);
}

function put(node, value) {
  const text = String(value);
  if (node.textContent !== text) node.textContent = text;
}

function clearInput() {
  if (stick && view.field.hasPointerCapture(stick.id)) view.field.releasePointerCapture(stick.id);
  stick = null;
  remote = null;
  pressed.clear();
}

function dispatch(command) {
  const action = typeof command === 'string' ? command : command?.type ?? command?.action;
  if (action === 'move') {
    if (s.phase !== 'playing' || !Number.isFinite(command.x) || !Number.isFinite(command.z)) return false;
    remote = { x: Math.max(-1, Math.min(1, command.x)), z: Math.max(-1, Math.min(1, command.z)) };
    return true;
  }
  if (action === 'stop') {
    remote = null;
    return true;
  }
  if (!game.action(command)) return false;
  if (action !== 'bomb' && action !== 'stage') clearInput();
  if (['start', 'restart', 'next_level', 'title'].includes(action)) noticeTime = 0;
  refresh();
  return true;
}

function local(command) {
  audio.unlock();
  return dispatch(command);
}

function layoutStage() {
  if (stageShown === s.stage) return;
  stageShown = s.stage;
  const stage = STAGES[s.stage];
  view.stage.value = s.stage;
  view.previous.disabled = s.stage === 0;
  view.following.disabled = s.stage === STAGES.length - 1;
  const patterns = { north: 'North entry', west: 'West entry', east: 'East entry', south: 'South entry',
    ring: 'Encirclement', cross: 'Crossfire' };
  put(view.briefing, stage.seconds + 's to boss · ' + patterns[stage.waves[0][2]] + ' · ' + stage.boss);
  put(view.mission, 'OP ' + String(s.stage + 1).padStart(2, '0') + ' / ' + stage.name.toUpperCase());
}

function setupModal() {
  const isUpgrade = s.pauseReason === 'upgrade' && s.phase === 'paused';
  const id = s.phase === 'paused' ? (isUpgrade ? 'upgrade-' + s.level : 'manual')
    : s.phase === 'victory' || s.phase === 'gameover' ? s.phase : '';
  if (modalId === id) return;
  const wasOpen = Boolean(modalId);
  modalId = id;
  view.overlay.hidden = !id;
  view.title.inert = Boolean(id);
  view.tools.inert = Boolean(id);
  view.mute.inert = Boolean(id);
  if (!id) {
    if (wasOpen) {
      if (returnFocus?.isConnected && !returnFocus.closest('[hidden]')) returnFocus.focus({ preventScroll: true });
      else if (s.phase === 'title') view.play.focus({ preventScroll: true });
      else view.pause.focus({ preventScroll: true });
    }
    return;
  }
  if (!wasOpen) returnFocus = document.activeElement;
  clearInput();
  view.choices.replaceChildren();
  const win = id === 'victory';
  const lost = id === 'gameover';
  put(view['dialog-kicker'], isUpgrade ? 'LEVEL ' + s.level : win || lost ? 'OPERATION REPORT' : 'OPERATION PAUSED');
  put(view['dialog-title'], isUpgrade ? 'Choose your upgrade' : win ? 'Sector secured' : lost ? 'Signal lost' : 'Take a breath');
  put(view['dialog-copy'], isUpgrade ? 'Pick one improvement for this run.' : win || lost
    ? s.score.toLocaleString() + ' score · ' + s.kills + ' kills · Level ' + s.level
    : 'Resume when you’re ready to rejoin the fight.');
  view['dialog-action'].hidden = isUpgrade;
  view['dialog-secondary'].hidden = isUpgrade;
  if (isUpgrade) {
    s.choices.forEach((upgrade, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'choice';
      const number = document.createElement('span');
      number.className = 'choice-index';
      number.textContent = '0' + (index + 1);
      const copy = document.createElement('span');
      const name = document.createElement('strong');
      name.textContent = upgrade.name;
      const description = document.createElement('small');
      description.textContent = upgrade.text;
      copy.append(name, description);
      button.append(number, copy);
      button.addEventListener('click', () => local({ type: 'upgrade', id: upgrade.id }));
      view.choices.append(button);
    });
  } else {
    resultAction = lost || win && s.stage === STAGES.length - 1 ? 'restart' : win ? 'next_level' : 'resume';
    put(view['dialog-action'], { restart: 'REPLAY', next_level: 'NEXT OPERATION', resume: 'RESUME' }[resultAction]);
    put(view['dialog-secondary'], 'Operation select');
  }
  view['dialog-title'].focus({ preventScroll: true });
}

function refresh() {
  const title = s.phase === 'title';
  view.title.hidden = !title;
  view.hud.hidden = title;
  view.tools.hidden = s.phase !== 'playing';
  view.bomb.disabled = !s.bombs;
  view.notice.hidden = s.phase !== 'playing' || !noticeTime;
  layoutStage();
  if (!title) {
    const remaining = Math.max(0, Math.ceil(STAGES[s.stage].seconds - s.elapsed));
    put(view.timer, s.boss ? 'BOSS' : Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0'));
    put(view.score, s.score.toLocaleString());
    put(view.kills, s.kills);
    put(view.level, 'LV ' + s.level);
    put(view.charges, s.bombs);
    put(view['health-label'], s.player.hp);
    view.health.max = s.player.maxHp;
    view.health.value = s.player.hp;
    view.xp.max = xpNeeded(s.level);
    view.xp.value = s.xp;
  }
  setupModal();
}

view.play.addEventListener('click', () => local('start'));
view.previous.addEventListener('click', () => local({ type: 'stage', index: s.stage - 1 }));
view.following.addEventListener('click', () => local({ type: 'stage', index: s.stage + 1 }));
view.stage.addEventListener('change', () => local({ type: 'stage', index: Number(view.stage.value) }));
view.pause.addEventListener('click', () => local('pause'));
view.bomb.addEventListener('click', () => local('bomb'));
view['dialog-action'].addEventListener('click', () => local(resultAction));
view['dialog-secondary'].addEventListener('click', () => local('title'));
view.mute.addEventListener('click', () => {
  audio.unlock();
  const muted = audio.toggle();
  view.mute.setAttribute('aria-pressed', String(muted));
  put(view.mute, muted ? 'SOUND OFF' : 'SOUND ON');
});

function pointerPosition(event) {
  const rect = view.field.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * FIELD.width / rect.width,
    z: (event.clientY - rect.top) * FIELD.height / rect.height
  };
}

view.field.addEventListener('pointerdown', event => {
  if (s.phase !== 'playing' || stick || event.button !== 0) return;
  audio.unlock();
  stick = { id: event.pointerId, ...pointerPosition(event), dx: 0, dz: 0 };
  view.field.setPointerCapture(event.pointerId);
});

view.field.addEventListener('pointermove', event => {
  if (event.pointerId !== stick?.id) return;
  const { x, z } = pointerPosition(event);
  const dx = x - stick.x;
  const dz = z - stick.z;
  const limit = Math.max(1, Math.hypot(dx, dz) / 36);
  stick.dx = dx / limit;
  stick.dz = dz / limit;
});

for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  view.field.addEventListener(name, event => {
    if (event.pointerId === stick?.id) stick = null;
  });
}

window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (s.phase === 'playing' && Object.hasOwn(fields, event.code)) {
    event.preventDefault();
    pressed.add(event.code);
    return;
  }
  if (event.repeat) return;
  if (event.code === 'Escape') {
    if (s.phase === 'playing') local('pause');
    else if (s.pauseReason === 'manual') local('resume');
  }
  if (event.code === 'KeyB') local('bomb');
  if (s.phase === 'paused' && s.pauseReason === 'upgrade' && /^[123]$/.test(event.key)) {
    const upgrade = s.choices[Number(event.key) - 1];
    if (upgrade) local({ type: 'upgrade', id: upgrade.id });
  }
});

window.addEventListener('keyup', event => pressed.delete(event.code));
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && s.phase === 'playing') dispatch('pause');
});

function movement() {
  if (stick) return { x: stick.dx / 36, z: stick.dz / 36 };
  if (pressed.size) {
    const input = { x: 0, z: 0 };
    for (const key of pressed) {
      input.x += fields[key][0];
      input.z += fields[key][1];
    }
    return input;
  }
  return remote ?? undefined;
}

function frame(timestamp) {
  const dt = lastTime === undefined ? 0 : Math.min(.034, Math.max(0, (timestamp - lastTime) / 1000));
  lastTime = timestamp;
  clock += dt;
  game.update(dt, movement());
  noticeTime = Math.max(0, noticeTime - dt);
  for (const event of game.drainEvents()) {
    if (event.text) {
      put(view.notice, event.text);
      noticeTime = 2.05;
    }
    renderer.effect(event);
    audio.play(event);
  }
  refresh();
  renderer.render(s, STAGES[s.stage], s.player ? game.drones() : [], clock, dt, stick);
  requestAnimationFrame(frame);
}

refresh();
requestAnimationFrame(frame);
bootstrapGameSdk('doomsday-survivor');
