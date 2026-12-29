import { bootstrapGameSdk } from './sdk.js';
import { FIELD, MODES, RULES, STAGES, UPGRADES } from './config.js';
import { Game, attackPower, maxHealth, upgradeCost } from './game.js';
import { Renderer } from './renderer.js';
import { DungeonAudio } from './audio.js';

const game = new Game();
const audio = new DungeonAudio();
const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(node => [node.id, node]));
const holds = new Map();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const setText = (node, value) => {
  const text = String(value);
  if (node.textContent !== text) node.textContent = text;
};

let selection = 0;
let mode = 0;
let renderer;
let presentedPhase;
let noticeTime = 0;

function getState() {
  const { phase, x, z } = game.state;
  const status = phases[phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x, z } },
    phase: status,
    result: status === 'win' || status === 'loss' ? status : null,
  };
}

function getStats() {
  const s = game.state;
  return {
    level: s.stage + 1, heroLevel: s.heroLevel, score: s.score, tick: s.tick,
    gold: s.gold, kills: s.kills, stageKills: s.stageKills, combo: s.combo,
    hp: s.hp, maxHp: maxHealth(s), attack: attackPower(s), weaponRank: s.lootRank,
    enemyHp: s.enemy?.hp ?? 0, skillCooldown: s.skillTimer,
  };
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  if (!input || typeof input !== 'object') return false;
  const s = game.state;
  let applied = false;
  const type = input.type ?? input.action;
  switch (type) {
    case 'start': {
      if (s.phase !== 'title') return false;
      const stage = input.level === undefined ? selection : Number.isInteger(input.level) ? input.level - 1 : -1;
      applied = game.start(stage, mode);
      if (applied) selection = stage;
      break;
    }
    case 'restart':
      applied = game.start(s.phase === 'title' ? selection : s.stage, s.phase === 'title' ? mode : s.mode);
      break;
    case 'pause':
      if (s.phase !== 'playing') return false;
      s.phase = 'paused';
      applied = true;
      break;
    case 'resume':
      if (s.phase !== 'paused') return false;
      s.phase = 'playing';
      applied = true;
      break;
    case 'next_level':
      applied = game.next();
      if (applied) selection = game.state.stage;
      break;
    case 'select_stage':
      if (s.phase !== 'title' || !Number.isInteger(input.level) || !STAGES[input.level - 1]) return false;
      selection = input.level - 1;
      applied = true;
      break;
    case 'toggle_mode':
      if (s.phase !== 'title') return false;
      mode = (mode + 1) % MODES.length;
      applied = true;
      break;
    case 'title':
      if (s.phase === 'title') return false;
      selection = s.stage;
      game.state = game.fresh(selection, mode, 'title');
      applied = true;
      break;
    case 'attack':
    case 'slash':
      applied = game.attack();
      break;
    case 'skill':
      applied = game.attack(true);
      break;
    case 'challenge_boss':
      applied = game.challenge();
      break;
    case 'upgrade':
      applied = game.upgrade(input.stat);
      break;
  }

  if (!applied) return false;
  if (['start', 'restart', 'next_level', 'title'].includes(type)) {
    renderer?.reset();
    game.events.length = 0;
    noticeTime = 0;
    holds.clear();
  }
  if (game.state.phase !== 'playing') holds.clear();
  if (renderer) drawHud();
  return true;
}

function runSelfTests() {
  const result = {};
  function check(name, detail, inspect) {
    try {
      result[name] = { pass: Boolean(inspect()), detail };
    } catch (error) {
      result[name] = { pass: false, detail: error.message };
    }
  }

  const live = game.state;
  const test = new Game();
  const step = (count = 1) => {
    for (let i = 0; i < count; i++) test.update(.05);
  };
  check('ready_contract', 'One connected player with valid coordinates and a ready preview.', () => {
    const state = getState();
    const player = state.players['player-1'];
    return test.state.phase === 'title' && test.state.tick === 0 && state.selfId === 'player-1' &&
      player.connected && Number.isFinite(player.x) && Number.isFinite(player.z);
  });
  check('live_clock', 'Reads and paused updates leave the clock unchanged. Playing advances it.', () => {
    const before = getStats().tick;
    if (getStats().tick !== before || !test.start(0, 0)) return false;
    step(2);
    test.state.phase = 'paused';
    step(2);
    test.state.phase = 'playing';
    return test.state.tick === 2 && live.tick === before;
  });
  check('slash_and_combo', 'Slash deals damage and obeys cooldown. Releasing attacks drops the combo.', () => {
    const hp = test.state.enemy.hp;
    const hit = test.attack() && !test.attack() && test.state.enemy.hp < hp && test.state.combo === 1;
    step(31);
    return hit && test.state.combo === 0;
  });
  check('moonbreak', 'Moonbreak interrupts a windup and consumes the skill cooldown.', () => {
    const enemy = test.state.enemy;
    enemy.tell = .6;
    return test.attack(true) && enemy.tell === 0 && test.state.ward > 0 && !test.attack(true);
  });
  check('upgrades_and_loot', 'Might spends gold and raises damage. A boss weapon adds combat power.', () => {
    const power = attackPower(test.state);
    const gold = test.state.gold;
    const cost = upgradeCost(test.state, 'power');
    if (!test.upgrade('power') || test.state.gold !== gold - cost || attackPower(test.state) <= power) return false;
    test.loot('Test Blade');
    return test.state.weapon === 'Test Blade' && test.state.lootRank === 1;
  });
  check('boss_and_progression', 'The gate opens after the listed patrols, and clearing the boss advances a floor.', () => {
    test.start(0, 0);
    if (test.challenge()) return false;
    for (const kind of STAGES[0].order) {
      if (test.state.enemy?.kind !== kind) return false;
      test.state.enemy.hp = 1;
      if (!test.attack()) return false;
      step(12);
    }
    if (!test.challenge()) return false;
    test.state.enemy.hp = 1;
    if (!test.attack()) return false;
    step(12);
    const boss = test.state.enemy;
    if (!boss?.boss) return false;
    boss.hp = 1;
    return test.attack() && test.state.phase === 'victory' && test.state.weapon === STAGES[0].weapon &&
      test.next() && test.state.stage === 1 && test.state.phase === 'playing';
  });
  check('loss_and_isolation', 'A lethal enemy strike ends combat. All test mutations stay isolated.', () => {
    test.state.hp = 1;
    test.state.enemy.tell = .01;
    step();
    return test.state.phase === 'gameover' && test.state.hp === 0 && game.state === live;
  });
  return result;
}

window.__omGame = { getState, getStats, sendAction, runSelfTests };
renderer = new Renderer(ui.field);

function progress(node, value, max) {
  if (node.max !== max) node.max = max;
  if (node.value !== value) node.value = value;
}

function drawHud() {
  const s = game.state;
  const phase = s.phase;
  const title = phase === 'title';
  const modal = phase === 'paused' || phase === 'victory' || phase === 'gameover';
  ui.title.hidden = !title;
  ui.combat.hidden = title;
  ui.combat.inert = modal;
  ui.overlay.hidden = !modal;

  if (title) {
    setText(ui['stage-number'], 'Floor ' + String(selection + 1).padStart(2, '0') + ' / ' + STAGES.length);
    setText(ui['stage-name'], STAGES[selection].name);
    setText(ui.mode, MODES[mode].name);
    ui.mode.setAttribute('aria-label', 'Difficulty: ' + MODES[mode].name);
  } else {
    const stage = STAGES[s.stage];
    const e = s.enemy;
    setText(ui['floor-number'], 'Floor ' + String(s.stage + 1).padStart(2, '0'));
    setText(ui.location, stage.name);
    setText(ui['hero-level'], 'Slayer level ' + s.heroLevel);
    setText(ui['health-text'], s.hp + ' / ' + maxHealth(s));
    progress(ui.health, s.hp, maxHealth(s));
    setText(ui['enemy-name'], e?.name ?? (s.bossQueued ? 'Boss approaching' : 'Between patrols'));
    setText(ui['enemy-hint'], e?.tell ? 'Incoming strike' : e?.boss ? 'Stage boss' : s.combo > 1 ? s.combo + ' hit combo' : '');
    progress(ui['enemy-health'], e?.hp ?? 0, e?.maxHp ?? 1);
    setText(ui.weapon, s.weapon + '  ·  ' + attackPower(s) + ' ATK');
    setText(ui.gold, s.gold);
    for (const stat of Object.keys(UPGRADES)) {
      const cost = upgradeCost(s, stat);
      setText(ui[stat].querySelector('small'), 'Lv ' + (s[stat] + 1) + ' · ' + cost + ' G');
      ui[stat].disabled = s.gold < cost || phase !== 'playing';
    }
    const remaining = Math.max(0, stage.order.length - s.stageKills);
    ui.boss.disabled = Boolean(remaining || s.bossQueued || e?.boss || phase !== 'playing');
    setText(ui.boss, e?.boss ? 'Boss battle' : s.bossQueued ? 'Challenge queued' : remaining ? 'Defeat ' + remaining + ' more to challenge boss' : 'Challenge ' + stage.boss);
    setText(ui['skill-status'], s.skillTimer ? s.skillTimer.toFixed(1) + 's' : 'Ready · Interrupt');
    ui.notice.hidden = noticeTime <= 0;
  }

  if (modal) {
    const finalFloor = s.stage === STAGES.length - 1;
    setText(ui['overlay-tag'], phase === 'paused' ? 'Dungeon expedition' : phase === 'victory' ? 'Victory' : 'Defeat');
    setText(ui['overlay-title'], phase === 'paused' ? 'Paused' : phase === 'victory' ? finalFloor ? 'The Crown Falls' : 'Boss Defeated' : 'You Fell');
    setText(ui['overlay-info'], phase === 'paused' ? 'Your expedition is on hold.' : phase === 'victory' ? STAGES[s.stage].ending + '\nWeapon acquired · ' + s.weapon : 'Score ' + s.score + ' · ' + s.kills + ' monsters defeated');
    setText(ui.continue, phase === 'paused' ? 'Resume' : phase === 'victory' && !finalFloor ? 'Next floor' : 'Try again');
  }
  if (presentedPhase && phase !== presentedPhase) {
    const target = modal ? ui.continue : title ? ui.play : ui.slash;
    target.focus({ preventScroll: true });
  }
  presentedPhase = phase;
}

function use(action) {
  audio.unlock();
  return sendAction(action);
}

function bindHold(node, action) {
  node.addEventListener('pointerdown', event => {
    if (event.button !== 0 || game.state.phase !== 'playing') return;
    event.preventDefault();
    node.setPointerCapture(event.pointerId);
    holds.set(event.pointerId, action);
    use(action);
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    node.addEventListener(event, e => holds.delete(e.pointerId));
  }
  node.addEventListener('click', event => {
    if (event.detail === 0) use(action);
  });
}

bindHold(ui.field, 'slash');
bindHold(ui.slash, 'slash');
bindHold(ui.skill, 'skill');
ui.play.onclick = () => use('start');
ui.prev.onclick = () => use({ type: 'select_stage', level: (selection - 1 + STAGES.length) % STAGES.length + 1 });
ui.next.onclick = () => use({ type: 'select_stage', level: (selection + 1) % STAGES.length + 1 });
ui.mode.onclick = () => use('toggle_mode');
ui.pause.onclick = () => use('pause');
ui.boss.onclick = () => use('challenge_boss');
ui.return.onclick = () => use('title');
ui.continue.onclick = () => {
  const s = game.state;
  use(s.phase === 'paused' ? 'resume' : s.phase === 'victory' && s.stage < STAGES.length - 1 ? 'next_level' : 'restart');
};
ui.sound.onclick = () => {
  audio.setMuted(!audio.muted);
  ui.sound.setAttribute('aria-pressed', String(audio.muted));
  ui.sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
};
for (const button of document.querySelectorAll('[data-upgrade]')) {
  button.onclick = () => use({ type: 'upgrade', stat: button.dataset.upgrade });
}

window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const s = game.state;
  if (event.code === 'Escape' && !event.repeat && ['playing', 'paused'].includes(s.phase)) {
    event.preventDefault();
    use(s.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (s.phase !== 'playing') return;
  const action = { KeyX: 'slash', KeyC: 'skill', Space: 'slash' }[event.code];
  if (!action || (event.code === 'Space' && event.target instanceof HTMLButtonElement)) return;
  event.preventDefault();
  if (event.repeat) return;
  holds.set(event.code, action);
  use(action);
});
window.addEventListener('keyup', event => holds.delete(event.code));
window.addEventListener('blur', () => holds.clear());
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state.phase === 'playing') sendAction('pause');
});

let previous;
let time = 0;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.min(RULES.maxFrame, Math.max(0, (now - previous) / 1000));
  previous = now;
  time += dt;
  if (game.state.phase === 'playing') {
    game.update(dt);
    const actions = new Set(holds.values());
    if (actions.has('skill')) game.attack(true);
    if (actions.has('slash')) game.attack();
  }
  if (game.state.phase !== 'playing') holds.clear();
  noticeTime = Math.max(0, noticeTime - dt);
  for (const event of game.events.splice(0)) {
    renderer.cue(event, STAGES[game.state.stage]);
    audio.play(event);
    if (['loot', 'upgrade', 'boss'].includes(event.type)) {
      setText(ui.notice, event.type === 'loot' ? 'Weapon acquired · ' + event.label : event.label ?? event.name);
      noticeTime = 2.15;
    }
  }
  drawHud();
  renderer.draw(game.state, time, dt, selection);
  requestAnimationFrame(frame);
}

drawHud();
requestAnimationFrame(frame);
bootstrapGameSdk('monster-boss-rpg');
