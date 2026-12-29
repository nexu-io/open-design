import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, RULES, CLASSES, ZONES, MODES, RESEARCH, dailySetup, clamp } from './config.js';
import { Game, makeProfile, purchaseResearch, researchCost, recordId, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { NecroAudio } from './audio.js';

const byId = id => document.getElementById(id);
const stage = byId('stage');
const canvas = byId('battlefield');
const arena = canvas.parentElement;
const title = byId('title-screen');
const hud = byId('hud');
const overlay = byId('overlay');
const panel = byId('panel');
const panelContent = byId('panel-content');
const panelActions = byId('panel-actions');
const modeSelect = byId('mode');
const zoneSelect = byId('zone');
const threatSelect = byId('threat');
const classes = byId('classes');
const play = byId('play');
const dashButton = byId('dash');
const notice = byId('notice');
const STORAGE_SLOT = 'opengame.necrofort.v2';
const phases = { title: 'ready', playing: 'playing', paused: 'paused', upgrade: 'paused', victory: 'win', gameover: 'loss' };
const selfId = 'player-1';

let saved = {};
try {
  saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT) || '{}') ?? {};
} catch {
  // An unavailable store leaves the game playable for this session.
}
const profile = makeProfile(saved.profile);
const game = new Game(profile);
const audio = new NecroAudio(saved.muted === true);
const renderer = new Renderer(canvas);
const options = { ...game.options };
const keys = new Set();
let automation = { x: 0, y: 0 };
let gesture;
let menu = '';
let dialogFocus;
let renderedPhase = '';
let noticeUntil = 0;
let shownDay = '';
const directions = {
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
};

const icons = {
  warden: 'M12 3 5 6v6c0 4 3 7 7 9 4-2 7-5 7-9V6zM9 12l2 2 4-5',
  hexer: 'm12 2 6 10-6 10-6-10zM2 12h20M12 6v12',
  strider: 'm15 2-10 12h6l-2 8 10-12h-6z',
  fang: 'm4 20 3-7L19 3l2 1-4 11-6 3zM9 15l6-6',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4v5l3 2',
  orbit: 'M3 12a9 6 0 1 0 18 0 9 6 0 1 0-18 0Zm9-4v8m-4-4h8',
  nova: 'm12 2 2 7 7-3-4 6 5 4-7-1-3 7-2-7-7 1 5-4-4-6 7 3z',
  magnet: 'M4 5h5v8a3 3 0 0 0 6 0V5h5v8a8 8 0 0 1-16 0z',
  stride: 'M3 8h9M3 16h5m5 5 7-9-4-2 3-6-9 8 4 2z',
};

function glyph(name) {
  return `<span class="glyph" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="${icons[name]}"/></svg></span>`;
}

function setText(id, value) {
  const element = byId(id);
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function save() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ profile, muted: audio.muted }));
  } catch {
    // Gameplay can continue when the browser denies persistent storage.
  }
}

function timeLabel(seconds) {
  const value = Math.max(0, Math.floor(seconds));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}

function effectiveOptions() {
  const daily = dailySetup();
  return options.mode === 'daily' ? { ...options, zone: daily.zone, classIndex: daily.classIndex, threat: daily.threat } : options;
}

function addOption(select, label, value, disabled = false) {
  const item = new Option(label, value);
  item.disabled = disabled;
  select.add(item);
}

for (const mode of MODES) addOption(modeSelect, mode.name, mode.id);
RULES.threatNames.forEach((name, index) => addOption(threatSelect, name, index));
for (const [index, kit] of CLASSES.entries()) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'class';
  button.style.setProperty('--glyph', kit.color);
  button.innerHTML = `${glyph(kit.id)}<span><strong>${kit.name}</strong><small>${kit.kit}</small></span>`;
  button.addEventListener('click', () => sendAction({ type: 'select_class', index }));
  classes.append(button);
}

function renderTitle() {
  const current = effectiveOptions();
  const fixed = current.mode === 'daily';
  const daily = dailySetup();
  shownDay = daily.date;
  const zone = ZONES[current.zone];
  modeSelect.value = current.mode;
  const optionLayout = `${fixed}:${profile.unlocked}`;
  if (zoneSelect.dataset.layout !== optionLayout) {
    zoneSelect.replaceChildren();
    for (const [index, item] of ZONES.entries()) {
      addOption(zoneSelect, `${String(index + 1).padStart(2, '0')}  ${item.name}`, index, !fixed && index >= profile.unlocked);
    }
    zoneSelect.dataset.layout = optionLayout;
  }
  zoneSelect.value = current.zone;
  threatSelect.value = current.threat;
  zoneSelect.disabled = threatSelect.disabled = fixed;
  [...classes.children].forEach((button, index) => {
    button.disabled = fixed;
    button.setAttribute('aria-pressed', String(index === current.classIndex));
  });
  const record = profile.records[recordId(current.mode, current.zone, current.threat, daily.date)];
  setText('launch-detail', current.mode === 'endless' ? 'SURVIVE THE HORDE' : `HOLD FOR ${timeLabel(fixed ? 75 : zone.seconds)}`);
  setText('zone-marker', fixed ? `DAILY RUN  /  ${daily.date}` : `ZONE ${String(current.zone + 1).padStart(2, '0')} / ${ZONES.length}`);
  setText('zone-name', zone.name);
  setText('zone-record', record ? `Best ${timeLabel(record.time)}  ·  ${record.score.toLocaleString()} pts` : MODES.find(mode => mode.id === current.mode).detail);
  setText('marks', profile.marks);
  setText('sound-label', audio.muted ? 'Sound off' : 'Sound on');
  byId('sound').setAttribute('aria-pressed', String(!audio.muted));
}

function bar(id, label, value, maximum) {
  const element = byId(id);
  const percent = clamp((value / maximum) * 100, 0, 100);
  const size = `${percent.toFixed(1)}%`;
  if (element.style.width !== size) element.style.width = size;
  const meter = element.parentElement;
  const text = String(Math.round(percent));
  if (meter.getAttribute('aria-valuenow') !== text) meter.setAttribute('aria-valuenow', text);
  setText(label, `${Math.ceil(value)} / ${maximum}`);
}

function renderHud() {
  const p = game.player;
  if (!p) return;
  setText('kit-name', game.kit.name);
  bar('health', 'health-label', p.hp, p.maxHp);
  byId('health-meter').classList.toggle('low', p.hp < p.maxHp * .3);
  bar('essence', 'essence-label', game.essence, game.upgradeCost);
  setText('rank', `Rank ${game.rank}`);
  setText('run-zone', game.zone.name);
  setText('clock', timeLabel(Number.isFinite(game.limit) ? Math.ceil(game.limit - game.time) : game.time));
  setText('clock-label', Number.isFinite(game.limit) ? 'TO EXTRACTION' : 'SURVIVED');
  setText('score', game.score.toLocaleString());
  setText('kills', `${game.kills} defeated`);
  byId('combo').hidden = game.combo < 3;
  if (game.combo >= 3) setText('combo', `${game.combo}× CHAIN`);
  const cooling = p.dashCharge > 0;
  if (dashButton.disabled !== cooling) dashButton.disabled = cooling;
  setText('dash-label', cooling ? `Dash ${p.dashCharge.toFixed(1)}s` : 'Dash ready');
  notice.hidden = game.time >= noticeUntil;
}

function addButton(label, callback, primary = false, target = panelActions) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = primary ? 'primary' : 'quiet';
  button.textContent = label;
  button.addEventListener('click', callback);
  target.append(button);
  return button;
}

function pane(kicker, heading, detail) {
  setText('panel-kicker', kicker);
  setText('panel-title', heading);
  setText('panel-detail', detail);
  panelContent.replaceChildren();
  panelActions.replaceChildren();
}

function rows(items) {
  const list = document.createElement('div');
  list.className = 'ledger';
  for (const { name, detail, id, label, disabled } of items) {
    const row = document.createElement('div');
    row.className = 'ledger-row';
    const copy = document.createElement('div');
    const heading = document.createElement('strong');
    const note = document.createElement('small');
    heading.textContent = name;
    note.textContent = detail;
    copy.append(heading, note);
    row.append(copy);
    if (id) {
      const buy = addButton(label, () => {
        if (!purchaseResearch(id, profile)) return;
        save();
        renderTitle();
        renderPanel(true);
        panelContent.querySelector(`[data-research="${id}"]:not(:disabled)`)?.focus();
        if (!panel.contains(document.activeElement)) panel.focus();
      }, false, row);
      buy.className = 'buy';
      buy.dataset.research = id;
      buy.disabled = disabled;
    }
    list.append(row);
  }
  panelContent.append(list);
}

function renderPanel(update = false) {
  const phase = game.phase;
  const open = Boolean(menu) || ['paused', 'upgrade', 'victory', 'gameover'].includes(phase);
  if (!open) {
    const wasOpen = !overlay.hidden;
    overlay.hidden = true;
    hud.inert = title.inert = false;
    if (wasOpen && dialogFocus && !dialogFocus.closest('[hidden]') && !dialogFocus.disabled) dialogFocus.focus();
    dialogFocus = null;
    return;
  }
  if (overlay.hidden) dialogFocus = document.activeElement;
  overlay.hidden = false;
  title.inert = hud.inert = true;
  if (menu === 'research') {
    pane('PERMANENT UPGRADES', 'Research', `${profile.marks} marks available. Earn more through runs, missions and contracts.`);
    rows(RESEARCH.map(item => {
      const cost = researchCost(item, profile);
      return {
        id: item.id, name: item.name, detail: `${item.detail} · Rank ${profile.research[item.id]}/5`,
        label: cost === null ? 'Max rank' : `${cost} marks`, disabled: cost === null || profile.marks < cost,
      };
    }));
    addButton('Back', closeMenu);
  } else if (menu === 'intel') {
    const current = effectiveOptions();
    const zone = ZONES[current.zone];
    const contract = profile.contract.date === dailySetup().date ? profile.contract : { kills: 0, paid: false };
    pane('FIELD OPERATIONS', 'Missions & contracts', 'Complete objectives to earn marks for permanent research.');
    rows([
      { name: `${zone.name} mission`, detail: profile.missions[zone.name] ? 'Complete · 12 marks earned' : `Defeat ${zone.goal} enemies in one Expedition run · 12 marks` },
      { name: 'Daily contract', detail: contract.paid ? 'Complete · 20 marks earned' : `Defeat 70 enemies in Daily runs · ${Math.min(70, contract.kills)}/70 · 20 marks` },
      { name: 'Extraction', detail: 'Survive to the end of an Expedition to open the next gate.' },
    ]);
    addButton('Back', closeMenu);
  } else if (phase === 'paused') {
    pane(game.zone.name, 'Run paused', 'Auto-fire targets the nearest enemy. Collect essence to equip modules.');
    addButton('Resume', () => sendAction('resume'), true);
    addButton('Restart', () => sendAction('restart'));
    addButton('Return to title', () => sendAction('title'));
  } else if (phase === 'upgrade') {
    pane(`RANK ${game.rank}`, 'Equip a module', 'Modules stack. Choose one to continue the run.');
    const list = document.createElement('div');
    list.className = 'upgrades';
    for (const item of game.choices) {
      const button = addButton('', () => sendAction({ type: 'upgrade', id: item.id }), false, list);
      button.className = 'module';
      button.style.setProperty('--glyph', item.color);
      button.innerHTML = `${glyph(item.glyph)}<span><strong>${item.name}</strong><small>${item.detail}</small></span>`;
    }
    panelContent.append(list);
  } else {
    const won = phase === 'victory';
    pane(game.zone.name, won ? 'Extraction secured' : 'The fort fell', won ? 'You survived the siege.' : 'Your run has ended.');
    const grid = document.createElement('div');
    grid.className = 'result-grid';
    const summary = [[timeLabel(game.time), 'Survived'], [game.score.toLocaleString(), 'Score'], [`+${game.payout}`, 'Marks']];
    for (const [value, label] of summary) {
      const item = document.createElement('div');
      item.innerHTML = `<strong>${value}</strong><small>${label}</small>`;
      grid.append(item);
    }
    panelContent.append(grid);
    const message = [game.missionPaid && 'Zone mission complete.', game.contractPaid && 'Daily contract complete.'].filter(Boolean).join(' ');
    if (message) {
      const note = document.createElement('p');
      note.className = 'result-note';
      note.textContent = message;
      panelContent.append(note);
    }
    if (won && game.options.mode === 'expedition' && game.options.zone + 1 < ZONES.length) {
      addButton('Next zone', () => sendAction('next_level'), true);
    }
    addButton('Run again', () => sendAction('restart'), panelActions.childElementCount === 0);
    addButton('Return to title', () => sendAction('title'));
  }
  if (!update) panel.focus();
}

function closeMenu() {
  menu = '';
  renderPanel();
}

function resetInput() {
  keys.clear();
  automation = { x: 0, y: 0 };
  gesture = undefined;
}

function syncPhase() {
  if (renderedPhase === game.phase) return;
  renderedPhase = game.phase;
  stage.dataset.phase = game.phase;
  const home = game.phase === 'title';
  title.hidden = !home;
  hud.hidden = home;
  if (game.phase !== 'playing') resetInput();
  if (home) renderTitle();
  else renderHud();
  if (game.phase === 'victory' || game.phase === 'gameover') save();
  renderPanel();
}

function movement() {
  let x = automation.x;
  let y = automation.y;
  for (const key of keys) {
    x += directions[key][0];
    y += directions[key][1];
  }
  if (gesture?.dragged) {
    x += gesture.dx;
    y += gesture.dy;
  }
  return { x: clamp(x, -1, 1), y: clamp(y, -1, 1) };
}

function startRun(settings, day) {
  resetInput();
  menu = '';
  audio.unlock();
  game.start(settings, day);
  noticeUntil = 0;
  renderHud();
  syncPhase();
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  const type = data?.type ?? data?.action;
  switch (type) {
    case 'start':
      if (game.phase !== 'title') return false;
      startRun(options);
      return true;
    case 'restart':
      if (game.phase === 'title') startRun(options);
      else startRun(game.options, game.options.mode === 'daily' ? dailySetup(game.day) : undefined);
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.phase !== 'victory' || game.options.mode !== 'expedition' || game.options.zone + 1 >= ZONES.length) return false;
      options.zone = game.options.zone + 1;
      startRun({ ...game.options, zone: options.zone });
      return true;
    case 'title':
      if (game.phase === 'title') return false;
      game.phase = 'title';
      break;
    case 'dash':
    case 'tap':
    case 'primary': {
      const move = movement();
      return game.dash(Number.isFinite(data.x) ? clamp(data.x, -1, 1) : move.x,
        Number.isFinite(data.y ?? data.z) ? clamp(data.y ?? data.z, -1, 1) : move.y);
    }
    case 'move':
    case 'swipe': {
      if (game.phase !== 'playing') return false;
      const { x, y, z } = data;
      automation = { x: Number.isFinite(x) ? clamp(x, -1, 1) : 0, y: Number.isFinite(y ?? z) ? clamp(y ?? z, -1, 1) : 0 };
      return true;
    }
    case 'upgrade': {
      const item = game.choices?.[data.index]?.id;
      if (!game.upgrade(data.id ?? item)) return false;
      break;
    }
    case 'select_mode':
      if (game.phase !== 'title' || !MODES.some(mode => mode.id === data.id)) return false;
      options.mode = data.id;
      renderTitle();
      return true;
    case 'select_zone':
    case 'select_class':
    case 'select_threat': {
      if (game.phase !== 'title' || options.mode === 'daily') return false;
      const index = data.index;
      const limits = { select_zone: profile.unlocked, select_class: CLASSES.length, select_threat: RULES.threatNames.length };
      if (!Number.isInteger(index) || index < 0 || index >= limits[type]) return false;
      const fields = { select_zone: 'zone', select_class: 'classIndex', select_threat: 'threat' };
      options[fields[type]] = index;
      renderTitle();
      return true;
    }
    default:
      return false;
  }
  syncPhase();
  return true;
}

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    const player = game.phase === 'title' ? undefined : game.player;
    return {
      selfId,
      players: { [selfId]: { connected: true, x: player?.x ?? 0, z: player?.y ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score ?? 0, level: (game.phase === 'title' ? effectiveOptions() : game.options).zone + 1,
      rank: game.rank ?? 0, kills: game.kills ?? 0, hp: game.player?.hp ?? 0, combo: game.combo ?? 0,
      bestCombo: game.bestCombo ?? 0, essence: game.essence ?? 0, time: game.time ?? 0, tick: game.tick,
    };
  },
  sendAction,
  runSelfTests,
};

function pointerPosition(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * FIELD.width / rect.width,
    y: (event.clientY - rect.top) * FIELD.height / rect.height,
    clientX: event.clientX, clientY: event.clientY,
  };
}

arena.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || gesture || event.button !== 0) return;
  audio.unlock();
  gesture = { ...pointerPosition(event), id: event.pointerId, dx: 0, dy: 0, dragged: false };
  arena.setPointerCapture(event.pointerId);
});
arena.addEventListener('pointermove', event => {
  if (!gesture || gesture.id !== event.pointerId) return;
  const dx = event.clientX - gesture.clientX;
  const dy = event.clientY - gesture.clientY;
  const radius = Math.hypot(dx, dy);
  if (radius > 6) gesture.dragged = true;
  gesture.dx = dx / Math.max(29, radius);
  gesture.dy = dy / Math.max(29, radius);
});
function endPointer(event) {
  if (!gesture || gesture.id !== event.pointerId) return;
  if (event.type === 'pointerup' && !gesture.dragged) {
    const p = pointerPosition(event);
    const dx = p.x - game.player.x;
    const dy = p.y - game.player.y;
    const amount = Math.max(1, Math.abs(dx), Math.abs(dy));
    sendAction({ type: 'dash', x: dx / amount, y: dy / amount });
  }
  gesture = undefined;
}
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) arena.addEventListener(type, endPointer);

window.addEventListener('keydown', event => {
  if (event.code === 'Escape') {
    if (menu) closeMenu();
    else if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (!overlay.hidden && event.key === 'Tab') {
    const buttons = [...panel.querySelectorAll('button:not(:disabled)')];
    if (buttons.length && (event.shiftKey ? document.activeElement === buttons[0] || document.activeElement === panel
      : document.activeElement === buttons.at(-1))) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
  }
  if (game.phase === 'upgrade' && /^Digit[1-3]$/.test(event.code)) {
    sendAction({ type: 'upgrade', index: Number(event.code.at(-1)) - 1 });
  }
  if (game.phase !== 'playing') return;
  if (directions[event.code]) {
    event.preventDefault();
    keys.add(event.code);
  } else if (event.code === 'Space' && event.target.tagName !== 'BUTTON') {
    event.preventDefault();
    if (!event.repeat) {
      audio.unlock();
      sendAction('dash');
    }
  }
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', resetInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});
modeSelect.addEventListener('change', () => sendAction({ type: 'select_mode', id: modeSelect.value }));
zoneSelect.addEventListener('change', () => sendAction({ type: 'select_zone', index: Number(zoneSelect.value) }));
threatSelect.addEventListener('change', () => sendAction({ type: 'select_threat', index: Number(threatSelect.value) }));
play.addEventListener('click', () => {
  play.blur();
  sendAction('start');
});
byId('pause').addEventListener('click', () => sendAction('pause'));
dashButton.addEventListener('click', () => {
  dashButton.blur();
  audio.unlock();
  sendAction('dash');
});
byId('sound').addEventListener('click', () => {
  audio.unlock();
  audio.setMuted(!audio.muted);
  save();
  renderTitle();
});
for (const id of ['research', 'intel']) {
  byId(id).addEventListener('click', () => {
    menu = id;
    renderPanel();
  });
}

const observer = new ResizeObserver(() => renderer.resize());
observer.observe(canvas);
renderer.resize();
syncPhase();
let previous;
let accumulator = 0;
const step = 1 / 60;
function frame(now) {
  const dt = previous === undefined ? 0 : clamp((now - previous) / 1000, 0, .05);
  previous = now;
  if (game.phase === 'playing') {
    accumulator += dt;
    const input = movement();
    while (accumulator >= step && game.phase === 'playing') {
      game.step(step, input);
      accumulator -= step;
    }
    audio.soundtrack(game.time);
    renderHud();
  }
  if (game.phase !== 'playing') accumulator = 0;
  for (const event of game.takeEvents()) {
    renderer.consume(event);
    audio.play(event);
    if (event.type === 'sentinel') {
      notice.textContent = 'SENTINEL APPROACHING';
      noticeUntil = game.time + 2.7;
    }
  }
  syncPhase();
  if (game.phase === 'title' && shownDay !== new Date().toISOString().slice(0, 10)) renderTitle();
  renderer.draw(game, document.hidden ? 0 : dt, game.phase === 'title' ? effectiveOptions().classIndex : game.options.classIndex, gesture);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('necrofort');
