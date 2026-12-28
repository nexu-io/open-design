import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, STAGES, UPGRADES } from './config.js';
import { clamp, createGame } from './game.js';
import { createAudio } from './audio.js';
import { createRenderer } from './renderer.js';

const byId = id => document.getElementById(id);
const audio = createAudio();
const game = createGame(audio.play);
const { state } = game;
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const input = { x: 0, z: 0, guard: false };
const pressed = new Set();
const held = new Map();
const joystick = byId('joystick');
const stick = byId('stick');
const picker = byId('stage-picker');
const chooseStage = byId('choose-stage');
const resultMain = byId('result-main');
const buttons = ['punch', 'missile', 'ultimate', 'guard'];
const bindings = { KeyJ: 'punch', Space: 'punch', KeyK: 'missile', KeyL: 'ultimate', KeyQ: 'guard', ShiftLeft: 'guard', ShiftRight: 'guard' };
const moveCodes = ['KeyA', 'KeyD', 'KeyW', 'KeyS', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
const storageSlot = 'wild-mech-clash-best';
const stageButtons = [];
let joystickPointer = null;
let phaseShown;
let best = 0;
try {
  best = Math.max(0, Number(sdkStorage.getItem(storageSlot)) || 0);
} catch {
  // A hosted preview may deny access to storage.
}

function snapshot(target) {
  const { player, phase } = target.state;
  const status = phases[phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: player?.x ?? 0, z: player?.z ?? 0 } },
    phase: status,
    result: status === 'win' || status === 'loss' ? status : null
  };
}

function stats(target) {
  const { tick, level, wave, score, kills, combo, bestCombo, player } = target.state;
  return { tick, score, level: level + 1, wave: Math.min(wave + 1, STAGES[level].waves.length),
    kills, combo, bestCombo, armor: player?.hp ?? 0, maxArmor: player?.maxHp ?? 0, energy: player?.energy ?? 0 };
}

function runSelfTests() {
  const tests = {
    contractPhases(test) {
      const ready = snapshot(test);
      test.action('start');
      test.action('pause');
      const paused = snapshot(test);
      test.action('resume');
      return ready.phase === 'ready' && ready.players[ready.selfId].connected && ready.players[ready.selfId].x === 0 &&
        paused.phase === 'paused' && snapshot(test).phase === 'playing';
    },
    simulationClock(test) {
      test.action('start');
      const before = stats(test).tick;
      test.step(.02);
      const after = stats(test).tick;
      test.action('pause');
      test.step(.02);
      return after === before + 1 && stats(test).tick === after && stats(test).tick === after;
    },
    arenaMovement(test) {
      test.action('start');
      const address = test.state.player;
      for (let i = 0; i < 80; i++) test.step(.025, { x: 1, z: 1 });
      const player = snapshot(test).players['player-1'];
      return address.x === FIELD.right && address.z === FIELD.bottom && player.x === address.x && player.z === address.z;
    },
    plasmaCombo(test) {
      test.action('start');
      const enemy = test.state.enemies[0];
      enemy.z = test.state.player.z - 47;
      test.action('punch');
      for (let i = 0; i < 13; i++) test.step(.025);
      test.action('punch');
      return enemy.hp === enemy.maxHp - 54 && stats(test).combo === 2 && stats(test).score > 0;
    },
    missileAndOverdrive(test) {
      test.action('start');
      const enemy = test.state.enemies[0];
      enemy.hp = enemy.maxHp = 90;
      const launch = test.action('missile') && test.state.shots.length === 3 && !test.action('missile');
      for (let i = 0; i < 40; i++) test.step(.025);
      const missileHit = enemy.hp < enemy.maxHp;
      test.state.player.energy = 100;
      return launch && missileHit && enemy.hp > 0 && test.action('ultimate') &&
        enemy.hp === 0 && test.state.player.energy === 0;
    },
    guardAndLoss(test) {
      test.action('start');
      const { player, enemies } = test.state;
      const enemy = enemies[0];
      enemy.z = player.z - 24;
      enemy.windup = .01;
      test.step(.02, { guard: true });
      const guarded = player.hp === player.maxHp - Math.ceil(enemy.spec.damage * .18);
      player.hp = 1;
      enemy.windup = .01;
      test.step(.02);
      const lost = snapshot(test).result === 'loss';
      test.action('restart');
      return guarded && lost && test.state.player.hp === player.maxHp;
    },
    stageProgression(test) {
      test.action('start');
      for (let wave = 0; wave < STAGES[0].waves.length; wave++) {
        for (const enemy of test.state.enemies) enemy.hp = 0;
        for (let i = 0; i < 35; i++) test.step(.025);
      }
      const won = snapshot(test).result === 'win';
      const upgraded = test.action('upgrade', 'armor') && !test.action('upgrade', 'damage');
      const advanced = test.action('next_level');
      test.action('restart');
      return won && upgraded && advanced && stats(test).level === 2 && stats(test).maxArmor === 152;
    }
  };
  return Object.fromEntries(Object.entries(tests).map(([name, test]) => {
    try {
      const pass = test(createGame());
      return [name, { pass: pass === true, detail: pass ? 'Verified on an isolated simulation.' : 'Simulation produced an unexpected result.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}

window.__omGame = {
  getState: () => snapshot(game),
  getStats: () => stats(game),
  sendAction,
  runSelfTests
};

const renderer = createRenderer(byId('field'));
const number = value => String(value).padStart(2, '0');
const points = value => String(value).padStart(6, '0');

function setPicker(open, returnFocus = true) {
  if (open === !picker.hidden) return;
  picker.hidden = !open;
  chooseStage.setAttribute('aria-expanded', String(open));
  if (open) stageButtons[state.level].focus();
  else if (returnFocus) chooseStage.focus();
}

function showStage() {
  byId('stage-index').textContent = number(state.level + 1);
  byId('stage-name').textContent = STAGES[state.level].name;
  stageButtons.forEach((button, index) => button.setAttribute('aria-pressed', String(index === state.level)));
}

function clearControls() {
  joystickPointer = null;
  stick.style.transform = '';
  input.x = 0;
  input.z = 0;
  input.guard = false;
  held.clear();
  pressed.clear();
  for (const name of buttons) byId(name).dataset.held = 'false';
}

function sendAction(action) {
  const raw = typeof action === 'string' ? action : action?.type ?? action?.action;
  const name = { attack: 'punch', strike: 'punch', skill: 'missile', missiles: 'missile', ult: 'ultimate', block: 'guard' }[raw] ?? raw;
  if (name === 'move' && state.phase === 'playing') {
    input.x = clamp(Number(action.x) || 0, -1, 1);
    input.z = clamp(Number(action.z ?? action.y) || 0, -1, 1);
    return true;
  }
  if (name === 'guard' && state.phase === 'playing') {
    input.guard = action?.active ?? action?.pressed ?? true;
    return true;
  }
  if (!name) return false;
  if (state.phase === 'title' && (name === 'start' || name === 'restart')) audio.unlock();
  const result = game.action(name, name === 'upgrade' ? action?.choice : action?.level);
  if (result) {
    if (['start', 'restart', 'pause', 'resume', 'next_level', 'title'].includes(name)) clearControls();
    if (name === 'upgrade') showResult();
    renderHud();
  }
  return result;
}

for (const [index, stage] of STAGES.entries()) {
  const button = document.createElement('button');
  const label = document.createElement('span');
  button.type = 'button';
  label.textContent = number(index + 1);
  button.append(label, stage.name);
  button.addEventListener('click', () => {
    state.level = index;
    showStage();
    setPicker(false);
  });
  byId('stage-list').append(button);
  stageButtons.push(button);
}

const upgrades = byId('upgrades');
const upgradeButtons = new Map();
for (const [choice, upgrade] of Object.entries(UPGRADES)) {
  const button = document.createElement('button');
  const title = document.createElement('strong');
  const detail = document.createElement('span');
  button.type = 'button';
  title.textContent = upgrade.label;
  detail.textContent = upgrade.description;
  button.append(title, detail);
  button.addEventListener('click', () => {
    if (sendAction({ type: 'upgrade', choice })) resultMain.focus();
  });
  byId('upgrade-list').append(button);
  upgradeButtons.set(choice, button);
}

function showResult() {
  const paused = state.phase === 'paused';
  const win = state.phase === 'victory';
  const final = win && state.level === STAGES.length - 1;
  byId('result-kind').textContent = paused ? 'MISSION PAUSED' : win ? 'ARENA CLEARED' : 'SIGNAL LOST';
  byId('result-title').textContent = paused ? 'Hold position' : final ? 'Wasteland champion' : win ? 'Hostiles down' : 'Mech disabled';
  byId('result-summary').textContent = paused ? 'Resume when ready.' : points(state.score) + ' points  /  ' + state.kills + ' knockouts';
  upgrades.hidden = !win || final;
  for (const [choice, button] of upgradeButtons) {
    button.disabled = !!state.upgrade;
    button.setAttribute('aria-pressed', String(state.upgrade === choice));
  }
  resultMain.textContent = paused ? 'RESUME' : final ? 'TITLE SCREEN' : win ? 'NEXT ARENA' : 'REDEPLOY';
  resultMain.disabled = win && !final && !state.upgrade;
  byId('result-retry').hidden = !paused;
  byId('result-exit').hidden = final;
  byId('result-actions').hidden = final;
}

function renderHud() {
  const title = state.phase === 'title';
  const playing = state.phase === 'playing';
  const { player } = state;
  if (phaseShown !== state.phase) {
    phaseShown = state.phase;
    byId('title').hidden = !title;
    byId('hud').hidden = title;
    byId('controls').hidden = !playing;
    byId('modal').hidden = playing || title;
    if (title) showStage();
    else setPicker(false, false);
    if ((state.phase === 'victory' || state.phase === 'gameover') && state.score > best) {
      best = state.score;
      try { sdkStorage.setItem(storageSlot, String(best)); } catch { /* Storage is optional. */ }
    }
    byId('record').textContent = 'BEST ' + points(best);
    if (!playing && !title) {
      clearControls();
      showResult();
      (resultMain.disabled ? upgradeButtons.values().next().value : resultMain).focus();
    }
  }
  if (!player) return;
  setText('mission-index', number(state.level + 1));
  setText('mission-name', STAGES[state.level].name);
  setText('wave-label', 'WAVE ' + Math.min(state.wave + 1, STAGES[state.level].waves.length) + ' / ' + STAGES[state.level].waves.length);
  setText('score', points(state.score));
  setText('armor-value', player.hp + ' / ' + player.maxHp);
  setText('power-value', player.energy + '%');
  byId('armor-fill').style.transform = 'scaleX(' + player.hp / player.maxHp + ')';
  byId('power-fill').style.transform = 'scaleX(' + player.energy / 100 + ')';
  setText('missile-label', player.missiles > 0 ? player.missiles.toFixed(1) + 's' : 'MISSILE');
  setText('ultimate-label', player.energy >= 100 ? 'FIRE' : 'ULT');
  byId('missile').setAttribute('aria-disabled', String(player.missiles > 0));
  byId('ultimate').setAttribute('aria-disabled', String(player.energy < 100));
  setText('announcement', !playing ? '' : state.intermission > 0 ? 'SQUAD DOWN' : state.banner > 0 ? 'WAVE ' + number(state.wave + 1) : '');
  setText('combo', playing && state.combo > 1 ? state.combo + ' HIT COMBO' : '');
}

function setText(id, text) {
  const node = byId(id);
  if (node.textContent !== text) node.textContent = text;
}

function moveJoystick(event) {
  const rect = joystick.getBoundingClientRect();
  const x = event.clientX - rect.left - rect.width / 2;
  const z = event.clientY - rect.top - rect.height / 2;
  const radius = rect.width * .33;
  const scale = Math.max(radius, Math.hypot(x, z));
  input.x = x / scale;
  input.z = z / scale;
  stick.style.transform = 'translate(' + input.x * radius + 'px,' + input.z * radius + 'px)';
}
joystick.addEventListener('pointerdown', event => {
  if (joystickPointer !== null || event.button !== 0) return;
  event.preventDefault();
  joystickPointer = event.pointerId;
  joystick.setPointerCapture(event.pointerId);
  moveJoystick(event);
});
joystick.addEventListener('pointermove', event => {
  if (event.pointerId === joystickPointer) moveJoystick(event);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  joystick.addEventListener(type, event => {
    if (event.pointerId !== joystickPointer) return;
    joystickPointer = null;
    input.x = 0;
    input.z = 0;
    stick.style.transform = '';
  });
}

for (const name of buttons) {
  const button = byId(name);
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || held.has(name)) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    held.set(name, event.pointerId);
    button.dataset.held = 'true';
    if (name !== 'guard') sendAction(name);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(type, event => {
      if (held.get(name) !== event.pointerId) return;
      held.delete(name);
      button.dataset.held = 'false';
    });
  }
  button.addEventListener('click', event => {
    if (event.detail !== 0) return;
    if (name === 'guard') sendAction({ type: name, active: !input.guard });
    else sendAction(name);
  });
}

chooseStage.addEventListener('click', () => setPicker(picker.hidden));
byId('close-picker').addEventListener('click', () => setPicker(false));
byId('play').addEventListener('click', () => sendAction('start'));
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('result-retry').addEventListener('click', () => sendAction('restart'));
byId('result-exit').addEventListener('click', () => sendAction('title'));
resultMain.addEventListener('click', () => {
  if (state.phase === 'paused') sendAction('resume');
  else if (state.phase === 'gameover') sendAction('restart');
  else sendAction(state.level === STAGES.length - 1 ? 'title' : 'next_level');
});
byId('sound').addEventListener('click', () => {
  audio.unlock();
  const muted = audio.toggle();
  byId('sound').setAttribute('aria-pressed', String(muted));
  setText('sound', muted ? 'SOUND OFF' : 'SOUND ON');
});
window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && !event.repeat) {
    if (!picker.hidden) setPicker(false);
    else if (state.phase === 'paused') sendAction('resume');
    else if (state.phase === 'playing') sendAction('pause');
    return;
  }
  if (state.phase !== 'playing' || (!moveCodes.includes(event.code) && !bindings[event.code])) return;
  if ((event.code === 'Space' || event.code.startsWith('Arrow')) && event.target instanceof HTMLButtonElement && event.target.matches(':focus-visible')) return;
  event.preventDefault();
  pressed.add(event.code);
  const name = bindings[event.code];
  if (!event.repeat && name && name !== 'guard') sendAction(name);
});
window.addEventListener('keyup', event => pressed.delete(event.code));
function pauseOnLeave() {
  if (state.phase === 'playing') sendAction('pause');
}
window.addEventListener('blur', pauseOnLeave);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseOnLeave();
});

let previous = null;
function frame(timestamp) {
  const dt = previous === null ? 0 : Math.min(.033, Math.max(0, (timestamp - previous) / 1000));
  previous = timestamp;
  if (state.phase === 'playing') {
    const actions = new Set([...pressed].map(code => bindings[code]));
    const horizontal = Number(pressed.has('KeyD') || pressed.has('ArrowRight')) - Number(pressed.has('KeyA') || pressed.has('ArrowLeft'));
    const vertical = Number(pressed.has('KeyS') || pressed.has('ArrowDown')) - Number(pressed.has('KeyW') || pressed.has('ArrowUp'));
    game.step(dt, {
      x: horizontal || input.x,
      z: vertical || input.z,
      guard: actions.has('guard') || held.has('guard') || input.guard,
      punch: actions.has('punch') || held.has('punch'),
      missile: actions.has('missile') || held.has('missile'),
      ultimate: actions.has('ultimate') || held.has('ultimate')
    });
    renderHud();
  }
  renderer.draw(state, timestamp / 1000);
  requestAnimationFrame(frame);
}

renderHud();
requestAnimationFrame(frame);
bootstrapGameSdk('wild-mech-clash');
