import { bootstrapGameSdk } from './sdk.js';
import { WORLD, RULES, STAGES, MODES, UPGRADES } from './config.js';
import { createGame, clamp } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
const { state } = game;
const el = id => document.getElementById(id);
const canvas = el('arena');
canvas.tabIndex = -1;
const renderer = createRenderer(canvas);
const audio = createAudio();
const title = el('title-screen'), hud = el('hud'), overlay = el('overlay');
const picker = el('stage'), sound = el('sound'), actions = el('panel-actions');
const activeKeys = new Set();
const motionKeys = new Set(['w', 'a', 's', 'd', 'arrowup', 'arrowleft', 'arrowdown', 'arrowright']);
const publicPhase = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const fields = Object.fromEntries(['round-name', 'wave', 'score', 'health-text', 'rank', 'health-fill',
  'xp-fill', 'dash-label', 'dash', 'panel-label', 'panel-title', 'panel-copy'].map(id => [id, el(id)]));
const number = new Intl.NumberFormat('en');
const twoDigits = value => String(value).padStart(2, '0');
let pointer = null, lastView = '', selectedStage = 0, selectedMode = 'trial';
let soundOn = true;

function sendAction(input, data) {
  const name = typeof input === 'string' ? input : input?.type ?? input?.action ?? input?.name;
  data = typeof input === 'string' ? data : input?.payload ?? input;
  if (name === 'start') data = { stage: selectedStage, mode: selectedMode, ...data };
  if (name === 'start' || name === 'restart' || name === 'swing' || name === 'dash' || name === 'resume') audio.unlock();
  const applied = game.action(name, data);
  if (applied) sync();
  return applied;
}

function runSelfTests() {
  const results = {};
  function check(name, test) {
    try {
      test();
      results[name] = { pass: true, detail: 'Verified using an isolated arena.' };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }
  function assert(value, message) { if (!value) throw new Error(message); }
  function fresh() {
    const test = createGame(() => .25);
    test.action('start');
    return test;
  }
  function spawnFirst(test) {
    for (let i = 0; i < 48; i++) test.step(.032);
    assert(test.state.enemies.length > 0, 'The first wave did not spawn.');
    return test.state.enemies[0];
  }
  function positionEnemy(test, enemy, offset = 42) {
    const { player } = test.state;
    enemy.x = player.x + offset; enemy.y = player.y; enemy.hp = 1;
  }

  check('stage setup', () => {
    const test = createGame();
    assert(test.state.phase === 'title' && test.state.tick === 0, 'Initial phase or tick is invalid.');
    assert(STAGES.length === 10 && STAGES.every(stage => stage.waves.flat().every(unit => unit.type)), 'Stage roster is invalid.');
    assert(test.action('start', { stage: 9, mode: 'frenzy' }), 'Stage selection failed.');
    assert(test.state.stage === 9 && test.state.mode === 'frenzy', 'Selected stage or mode was ignored.');
  });
  check('bounded movement and live tick', () => {
    const test = fresh();
    const x = test.state.player.x;
    test.action('move', { x: 1, z: 0 }); test.step(.02);
    assert(test.state.tick === 1 && test.state.player.x > x, 'Simulation did not advance.');
    for (let i = 0; i < 120; i++) test.step(.016);
    assert(test.state.player.x === WORLD.right, 'Player crossed the arena edge.');
  });
  check('axe hit, score and cooldown', () => {
    const test = fresh(), target = spawnFirst(test);
    positionEnemy(test, target);
    assert(test.action('swing'), 'Axe swing was rejected.');
    assert(!test.state.enemies.includes(target) && test.state.score > 0 && test.state.combo === 1, 'The hit did not score.');
    assert(!test.action('swing'), 'Axe cooldown was bypassed.');
  });
  check('dash and cooldown', () => {
    const test = fresh();
    const p = test.state.player, x = p.x;
    test.action('move', { x: 1, y: 0 });
    assert(test.action('dash') && !test.action('dash'), 'Dash cooldown is invalid.');
    test.step(.03);
    assert(p.x - x > RULES.speed * .03 && p.dash > 0, 'Dash did not accelerate the player.');
  });
  check('power-up and upgrade', () => {
    const test = fresh(), target = spawnFirst(test), { player } = test.state;
    player.hp = 50;
    test.state.loot.push({ type: 'mend', x: player.x, y: player.y, life: 2 });
    test.step(.016);
    assert(player.hp === 75 && !test.state.loot.length, 'Healing loot did not apply.');
    positionEnemy(test, target);
    test.state.xp = test.xpTarget(1) - 1;
    test.action('swing');
    const choice = test.state.upgrades[0];
    assert(test.state.phase === 'paused' && choice && !test.action('resume'), 'Upgrade selection did not hold the arena.');
    assert(test.action('upgrade', { choice }) && test.state.level === 2 && test.state.phase === 'playing', 'Upgrade could not be equipped.');
  });
  check('pause and restart', () => {
    const test = fresh();
    test.step(.02); test.action('pause');
    const tick = test.state.tick;
    test.step(.02);
    assert(test.state.tick === tick && test.state.phase === 'paused', 'Paused simulation advanced.');
    assert(test.action('resume'), 'Resume failed.');
    test.state.player.hp = 5;
    test.action('restart');
    assert(test.state.player.hp === RULES.health && test.state.score === 0 && test.state.tick === tick, 'Restart did not reset the run.');
  });
  check('victory, next stage and defeat', () => {
    const test = fresh();
    test.state.wave = STAGES[0].waves.length;
    test.state.between = .84;
    test.step(.02);
    assert(test.state.phase === 'victory' && test.action('next_level') && test.state.stage === 1, 'Victory did not unlock the next stage.');
    const target = spawnFirst(test), { player } = test.state;
    player.hp = 1;
    target.x = player.x - 17; target.y = player.y; target.tell = .01; target.attackAngle = 0;
    test.step(.02);
    assert(test.state.phase === 'gameover' && player.hp === 0, 'A lethal blow did not end the run.');
  });
  return results;
}

window.__omGame = {
  getState() {
    const phase = publicPhase[state.phase];
    const live = state.phase !== 'title';
    return { selfId: 'player-1', players: { 'player-1': {
      connected: true, x: live ? state.player.x : 0, z: live ? state.player.y : 0,
    } }, phase, result: phase === 'win' || phase === 'loss' ? phase : null };
  },
  getStats() {
    return { score: state.score, level: state.level, stage: state.stage + 1, wave: state.wave,
      health: state.player.hp, maxHealth: state.player.maxHealth, kills: state.kills, combo: state.combo,
      bestCombo: state.bestCombo, tick: state.tick, elapsed: state.elapsed };
  },
  sendAction,
  runSelfTests,
};

function showSelection() {
  picker.value = `${selectedMode}:${selectedStage}`;
  el('stage-number').textContent = `STAGE ${twoDigits(selectedStage + 1)} / ${STAGES.length} · ${selectedMode === 'trial' ? 'TRIAL' : 'FRENZY'}`;
  el('stage-name').textContent = STAGES[selectedStage].name;
}

for (const [mode, settings] of Object.entries(MODES)) {
  const group = document.createElement('optgroup');
  group.label = settings.name;
  STAGES.forEach((stage, i) => {
    group.append(new Option(`${twoDigits(i + 1)} · ${stage.name}`, `${mode}:${i}`));
  });
  picker.append(group);
}
picker.addEventListener('change', () => {
  const [mode, stage] = picker.value.split(':');
  selectedMode = mode;
  selectedStage = Number(stage);
  showSelection();
});
showSelection();
sound.addEventListener('click', () => {
  soundOn = !soundOn;
  sound.setAttribute('aria-pressed', String(soundOn));
  sound.querySelector('span').textContent = soundOn ? 'SOUND ON' : 'SOUND OFF';
  audio.setEnabled(soundOn);
});

function text(id, value) {
  if (fields[id].textContent !== value) fields[id].textContent = value;
}

function panel(label, heading, copy) {
  text('panel-label', label); text('panel-title', heading); text('panel-copy', copy);
  actions.replaceChildren();
}

function button(label, action, kind = 'primary', payload) {
  const control = document.createElement('button');
  control.type = 'button';
  control.className = kind;
  control.textContent = label;
  control.addEventListener('click', () => sendAction(action, payload));
  actions.append(control);
  return control;
}

function syncView() {
  const view = `${state.phase}:${state.reason}:${state.level}`;
  if (view === lastView) return;
  lastView = view;
  pointer = null;
  activeKeys.clear();
  const isTitle = state.phase === 'title';
  const isPlaying = state.phase === 'playing';
  title.hidden = !isTitle;
  hud.hidden = isTitle;
  hud.inert = !isPlaying;
  overlay.hidden = isTitle || isPlaying;
  if (overlay.hidden) {
    if (isPlaying) canvas.focus({ preventScroll: true });
    else if (document.activeElement !== document.body) el('play').focus({ preventScroll: true });
    return;
  }
  if (state.phase === 'victory' || state.phase === 'gameover') {
    const won = state.phase === 'victory';
    const hasNext = state.stage + 1 < STAGES.length;
    panel(STAGES[state.stage].name, won ? (hasNext ? 'Arena conquered' : 'Iron Crown claimed') : 'The horde wins',
      `${number.format(state.score)} points · ${state.kills} defeated · best combo ×${state.bestCombo}`);
    button(won && hasNext ? 'NEXT STAGE' : 'PLAY AGAIN', won && hasNext ? 'next_level' : 'restart');
    button('Stage select', 'title', 'secondary');
  } else if (state.reason === 'upgrade') {
    panel(`LEVEL ${state.level + 1}`, 'Choose a skill', 'Your upgrades stack for the rest of the run.');
    for (const id of state.upgrades) {
      const skill = UPGRADES[id];
      const choice = button('', 'upgrade', 'choice', { choice: id });
      const mark = document.createElement('span'), detail = document.createElement('span');
      const description = document.createElement('small');
      mark.className = 'choice-mark'; mark.textContent = skill.mark; mark.setAttribute('aria-hidden', 'true');
      detail.textContent = skill.name; description.textContent = skill.description;
      detail.append(description); choice.append(mark, detail);
    }
  } else {
    panel(STAGES[state.stage].name, 'Paused', 'WASD to run · Space to swing · Shift to dash');
    button('RESUME', 'resume');
    button('Restart stage', 'restart', 'secondary');
    button('Stage select', 'title', 'secondary');
  }
  actions.firstElementChild?.focus({ preventScroll: true });
}

function syncHUD() {
  const stage = STAGES[state.stage], p = state.player;
  text('round-name', `${twoDigits(state.stage + 1)} · ${stage.name}`);
  text('wave', state.wave ? `Wave ${state.wave} / ${stage.waves.length}` : 'Get ready');
  text('score', number.format(state.score));
  text('health-text', `${Math.ceil(p.hp)} / ${p.maxHealth}`);
  text('rank', `LEVEL ${state.level}`);
  fields['health-fill'].style.transform = `scaleX(${p.hp / p.maxHealth})`;
  fields['xp-fill'].style.transform = `scaleX(${Math.min(1, state.xp / game.xpTarget(state.level))})`;
  text('dash-label', p.dashCooldown > 0 ? `${p.dashCooldown.toFixed(1)}s` : 'DASH');
  fields.dash.classList.toggle('ready', !p.dashCooldown);
}

function sync() {
  for (const event of game.drainEvents()) {
    renderer.effects(event);
    audio.play(event);
    if (event.type === 'start') {
      selectedStage = state.stage;
      selectedMode = state.mode;
      showSelection();
    }
  }
  syncView();
  if (state.phase !== 'title') syncHUD();
}

for (const id of ['play', 'pause', 'dash', 'swing']) {
  el(id).addEventListener('click', () => sendAction(id === 'play' ? 'start' : id));
}

function location(event) {
  const bounds = canvas.getBoundingClientRect();
  return { x: (event.clientX - bounds.left) / bounds.width * WORLD.width,
    y: (event.clientY - bounds.top) / bounds.height * WORLD.height };
}

canvas.addEventListener('pointerdown', event => {
  if (state.phase !== 'playing' || pointer || event.button !== 0) return;
  audio.unlock();
  canvas.setPointerCapture(event.pointerId);
  pointer = { ...location(event), id: event.pointerId, dx: 0, dy: 0, dragged: false };
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== pointer?.id) return;
  const point = location(event);
  const x = point.x - pointer.x, y = point.y - pointer.y;
  if (Math.hypot(x, y) > 8) pointer.dragged = true;
  if (!pointer.dragged) return;
  const length = Math.max(28, Math.hypot(x, y));
  pointer.dx = x / length; pointer.dy = y / length;
  game.action('move', { x: pointer.dx, y: pointer.dy });
});
function release(event) {
  if (event.pointerId !== pointer?.id) return;
  const tap = !pointer.dragged && event.type === 'pointerup';
  if (pointer.dragged) {
    const motion = keyboardMotion();
    game.action('move', motion);
  }
  pointer = null;
  if (tap) sendAction('swing', location(event));
}
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(name, release);

function keyboardMotion() {
  const down = (a, b) => Number(activeKeys.has(a) || activeKeys.has(b));
  return { x: down('d', 'arrowright') - down('a', 'arrowleft'), y: down('s', 'arrowdown') - down('w', 'arrowup') };
}

window.addEventListener('keydown', event => {
  const key = event.key.toLowerCase();
  if (!overlay.hidden && key === 'tab') {
    const first = actions.firstElementChild, last = actions.lastElementChild;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    return;
  }
  if (key === 'escape' && !event.repeat) {
    if (state.phase === 'playing') sendAction('pause');
    else if (state.reason === 'pause') sendAction('resume');
    return;
  }
  if (state.phase !== 'playing') return;
  if (motionKeys.has(key)) {
    event.preventDefault();
    activeKeys.add(key);
    if (!pointer?.dragged) game.action('move', keyboardMotion());
  } else if (key === ' ' && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    sendAction('swing');
  } else if (key === 'shift' && !event.repeat) {
    event.preventDefault();
    sendAction('dash');
  }
});
window.addEventListener('keyup', event => {
  if (activeKeys.delete(event.key.toLowerCase()) && !pointer?.dragged) game.action('move', keyboardMotion());
});
function clearControls() {
  activeKeys.clear(); pointer = null;
  game.action('move', { x: 0, y: 0 });
}
window.addEventListener('blur', clearControls);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearControls();
    if (state.phase === 'playing') sendAction('pause');
  }
});

new ResizeObserver(renderer.resize).observe(canvas);
renderer.resize();
sync();
renderer.frame(state, 0);
let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : clamp((now - previous) / 1000, 0, .033);
  previous = now;
  game.step(dt);
  sync();
  renderer.frame(state, dt, pointer?.dragged ? pointer : null);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('crazy-barbarian-rogue');
