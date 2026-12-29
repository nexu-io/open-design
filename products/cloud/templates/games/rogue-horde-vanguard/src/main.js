import { bootstrapGameSdk } from './sdk.js';
import { FIELD, RULES, STAGES, xpGoal, clamp } from './config.js';
import { Game, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = new Game();
const arena = document.getElementById('arena');
const canvas = document.getElementById('field');
const renderer = createRenderer(canvas);
const audio = createAudio();
const get = id => document.getElementById(id);
const format = new Intl.NumberFormat('en-US');
const directions = {
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
};
const keys = new Set();
let stick = null;
let panelPhase = '';
let lastPhase = '';
let announcement = '';
let announceUntil = 0;
let hudTimer = 0;

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

function setText(id, value) {
  const node = get(id);
  const text = String(value);
  if (node.textContent !== text) node.textContent = text;
}

function stopInput() {
  if (stick && canvas.hasPointerCapture(stick.id)) canvas.releasePointerCapture(stick.id);
  stick = null;
  keys.clear();
  game.stopMove();
}

function dispatchEvents() {
  if (!game.events?.length) return;
  const events = game.events.splice(0);
  renderer.effects(events);
  for (const event of events) {
    audio.play(event.type);
    if (event.type === 'wave') {
      announcement = event.name;
      announceUntil = game.time + 1.8;
    }
  }
}

function sendAction(input, payload) {
  const type = typeof input === 'string' ? input : input?.type ?? input?.action;
  const oldPhase = game.phase;
  if (!game.action(input, payload)) return false;
  if (['start', 'restart', 'next_level', 'title'].includes(type)) {
    stopInput();
    renderer.reset();
    announcement = '';
    announceUntil = 0;
  }
  if (oldPhase !== game.phase && game.phase !== 'playing') stopInput();
  dispatchEvents();
  refresh();
  return true;
}

function selectStage(delta) {
  const index = (game.index + delta + STAGES.length) % STAGES.length;
  sendAction('select_level', { level: index + 1 });
}

function panelButton(text, action, primary = false) {
  const button = document.createElement('button');
  button.className = primary ? 'primary' : 'secondary';
  button.textContent = text;
  button.addEventListener('click', () => sendAction(action));
  get('panel-actions').append(button);
}

function showPanel(phase) {
  if (phase === panelPhase && phase !== 'draft') return;
  panelPhase = phase;
  const overlay = get('overlay');
  overlay.hidden = !phase;
  get('hud').inert = Boolean(phase);
  if (!phase) return;
  const actions = get('panel-actions');
  actions.replaceChildren();
  const descriptions = {
    draft: ['LEVEL ' + game.level, 'Choose an upgrade', 'Evolve your build for this run.'],
    paused: [game.stage.name, 'Paused', 'The horde will wait.'],
    victory: [game.stage.name, game.index === STAGES.length - 1 ? 'The breach is sealed' : 'Stage cleared', 'Final score ' + format.format(game.score) + '  ·  ' + game.kills + ' defeated'],
    gameover: [game.stage.name, 'Vanguard down', 'Final score ' + format.format(game.score) + '  ·  ' + game.kills + ' defeated'],
  };
  const [kicker, title, copy] = descriptions[phase];
  setText('panel-kicker', kicker);
  setText('panel-title', title);
  setText('panel-copy', copy);
  if (phase === 'draft') {
    for (const option of game.draft) {
      const button = document.createElement('button');
      button.className = 'upgrade';
      button.style.setProperty('--skill', option.color);
      const mark = document.createElement('i');
      mark.setAttribute('aria-hidden', 'true');
      const text = document.createElement('span');
      const name = document.createElement('strong');
      const description = document.createElement('small');
      const rank = game.ranks[option.id];
      name.textContent = option.name + ' · ' + (rank + 1);
      description.textContent = option.copy[Number(rank > 0)];
      if (option.id === 'nova' && game.ranks.orbit >= 2) description.textContent += ' Halo Blades amplify its damage.';
      if (option.id === 'orbit' && rank === 1) description.textContent += ' Amplifies Briar Nova.';
      if (option.id === 'arc' && game.ranks.tempo >= 2) description.textContent += ' Quickdraw adds a chain target.';
      if (option.id === 'tempo' && rank === 1) description.textContent += ' Adds a Storm Link target.';
      text.append(name, description);
      button.append(mark, text);
      button.addEventListener('click', () => sendAction({ type: 'choose_upgrade', id: option.id }));
      actions.append(button);
    }
  } else if (phase === 'paused') {
    panelButton('Resume', 'resume', true);
    panelButton('Restart stage', 'restart');
    panelButton('Main menu', 'title');
  } else {
    const next = phase === 'victory' && game.index < STAGES.length - 1;
    if (next) panelButton('Next stage', 'next_level', true);
    panelButton(phase === 'gameover' ? 'Try again' : 'Replay stage', 'restart', !next);
    panelButton('Main menu', 'title');
  }
  get('panel-title').focus({ preventScroll: true });
}

function refreshHud() {
  const { player, boss } = game;
  if (!player) return;
  const seconds = Math.floor(game.time);
  setText('clock', Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'));
  setText('wave-label', boss ? 'Boss encounter' : 'Wave ' + (game.wave + 1) + ' / ' + game.stage.waves.length);
  setText('score', format.format(game.score));
  setText('combo', game.combo >= 2 ? 'COMBO ×' + game.combo : '');
  setText('health-number', player.hp + ' / ' + player.maxHp);
  get('health').max = player.maxHp;
  get('health').value = player.hp;
  setText('level', 'LV ' + game.level);
  get('xp').max = xpGoal(game.level);
  get('xp').value = game.xp;
  get('dash').disabled = player.cooldown > 0;
  setText('dash-label', player.cooldown > 0 ? Math.ceil(player.cooldown) + 's' : 'DASH');
  get('boss').hidden = !boss;
  if (boss) {
    setText('boss-name', game.stage.boss);
    get('boss-fill').style.width = 100 * Math.max(0, boss.hp) / boss.maxHp + '%';
  }
  setText('announcement', game.time < announceUntil ? announcement : '');
}

function refresh() {
  const title = game.phase === 'title';
  arena.dataset.phase = game.phase;
  get('home').hidden = !title;
  get('hud').hidden = title;
  get('pause').disabled = game.phase !== 'playing';
  if (title) {
    setText('sector-count', String(game.index + 1).padStart(2, '0') + ' / ' + STAGES.length);
    setText('stage-name', game.stage.name);
    setText('stage-brief', game.stage.brief);
    get('sector-count').closest('.deployment').style.setProperty('--accent', game.stage.hue);
  } else {
    setText('stage-label', game.stage.name);
    refreshHud();
  }
  const panel = ['paused', 'draft', 'victory', 'gameover'].includes(game.phase) ? game.phase : '';
  showPanel(panel);
  if (lastPhase !== game.phase && !panel && lastPhase) {
    get(title ? 'start' : 'pause').focus({ preventScroll: true });
  }
  lastPhase = game.phase;
}

get('previous').addEventListener('click', () => selectStage(-1));
get('next').addEventListener('click', () => selectStage(1));
get('start').addEventListener('click', () => sendAction('start'));
get('pause').addEventListener('click', () => sendAction('pause'));
get('dash').addEventListener('click', () => sendAction('dash'));
window.addEventListener('pointerdown', audio.unlock, { passive: true });

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || stick || event.button !== 0) return;
  const point = renderer.toField(event.clientX, event.clientY);
  stick = { id: event.pointerId, ...point, dx: 0, dy: 0 };
  canvas.setPointerCapture(event.pointerId);
  game.action('stop');
});
canvas.addEventListener('pointermove', event => {
  if (stick?.id !== event.pointerId) return;
  const point = renderer.toField(event.clientX, event.clientY);
  const x = point.x - stick.x;
  const y = point.y - stick.y;
  const gap = Math.hypot(x, y);
  const strength = clamp((gap - 4) / 28, 0, 1);
  stick.dx = strength ? x / gap * strength : 0;
  stick.dy = strength ? y / gap * strength : 0;
  game.action({ type: 'move', dx: stick.dx, dy: stick.dy });
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (stick?.id !== event.pointerId) return;
    stick = null;
    updateKeys();
  });
}

function updateKeys() {
  if (stick || game.phase !== 'playing') return;
  let dx = 0;
  let dy = 0;
  for (const key of keys) {
    dx += directions[key][0];
    dy += directions[key][1];
  }
  game.action({ type: 'move', dx, dy });
}

window.addEventListener('keydown', event => {
  audio.unlock();
  if (event.key === 'Tab' && panelPhase) {
    const buttons = Array.from(get('panel-actions').querySelectorAll('button'));
    const first = buttons[0];
    const last = buttons.at(-1);
    if (first && document.activeElement === get('panel-title') && event.shiftKey) {
      event.preventDefault();
      last.focus();
    } else if (first && (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
    return;
  }
  if (event.code === 'Escape' && !event.repeat) {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
    return;
  }
  if (game.phase === 'draft' && /^Digit[1-3]$/.test(event.code) && !event.repeat) {
    const option = game.draft[Number(event.key) - 1];
    if (option) sendAction({ type: 'choose_upgrade', id: option.id });
    return;
  }
  if (game.phase !== 'playing') return;
  if (event.code === 'Space' && !event.repeat) {
    event.preventDefault();
    sendAction('dash');
  } else if (Object.hasOwn(directions, event.code)) {
    event.preventDefault();
    keys.add(event.code);
    updateKeys();
  }
});
window.addEventListener('keyup', event => {
  if (keys.delete(event.code)) updateKeys();
});
window.addEventListener('blur', () => sendAction('pause'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

new ResizeObserver(renderer.resize).observe(canvas);
let lastFrame = 0;
function frame(now) {
  const dt = lastFrame ? clamp((now - lastFrame) / 1000, 0, RULES.maxFrame) : 0;
  lastFrame = now;
  game.step(dt);
  dispatchEvents();
  if (game.phase !== lastPhase) {
    if (game.phase !== 'playing') stopInput();
    refresh();
  }
  hudTimer += dt;
  if (game.phase === 'playing' && hudTimer >= 0.1) {
    refreshHud();
    hudTimer = 0;
  }
  const visibleEffects = game.phase === 'paused' ? 0 : dt;
  renderer.draw(game, visibleEffects, stick && {
    ...stick, x: clamp(stick.x, 26, FIELD.width - 26), y: clamp(stick.y, 26, FIELD.height - 26),
  });
  requestAnimationFrame(frame);
}

refresh();
requestAnimationFrame(frame);
bootstrapGameSdk('rogue-horde-vanguard');
