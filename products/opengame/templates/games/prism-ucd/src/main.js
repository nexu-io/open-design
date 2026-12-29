import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, SHOT, SKINS, STAGES, UPGRADES } from './config.js';
import { PrismGame } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const STORAGE_SLOT = 'prism-ucd.v2';
const byId = id => document.getElementById(id);
const frame = byId('frame');
const canvas = byId('canvas');
const title = byId('title');
const hud = byId('hud');
const overlay = byId('overlay');
const sheet = byId('sheet');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

function load() {
  try { return JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) ?? {}; }
  catch { return {}; }
}
const saved = load();
const audio = createAudio(saved.muted === true);
const renderer = createRenderer(canvas);
const game = new PrismGame(saved.profile, (type, event) => {
  audio.play(type, event);
  renderer.effect(type, event, game.skin);
}, save);

let pointer = null;
let keyboardCharging = false;
let panel = '';
let shopTab = 'skins';
let returnFocus = null;
let noticeTimer;
let shownPhase;
let resultDelay = 0;
let previous;
let clock = 0;

function save() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ profile: game.profile, muted: audio.muted })); }
  catch { /* The in-memory profile still works when storage is unavailable. */ }
}

const stageNumber = index => String(index + 1).padStart(2, '0');

function setText(id, text) {
  const element = byId(id);
  if (element.textContent !== String(text)) element.textContent = text;
}

function refreshHud() {
  setText('wallet', game.profile.coins);
  setText('score', game.score);
  setText('shots', game.mode === 'practice' ? '∞' : game.shots);
  setText('remaining', game.remaining);
  setText('hint', game.ball ? 'Shot in flight' : game.charging
    ? game.ideal ? 'Release now!' : 'Release in the bright band'
    : game.fired ? 'Hold, aim, then release' : game.stage.lesson);
  byId('meter-fill').style.transform = `scaleX(${game.power})`;
  byId('sweet-band').parentElement.classList.toggle('perfect', game.charging && game.ideal);
}

function refresh() {
  const isTitle = game.phase === 'title';
  title.hidden = !isTitle;
  hud.hidden = isTitle;
  frame.classList.toggle('premium', Boolean(game.skin.animation));
  frame.style.setProperty('--flair', game.skin.colors[0]);
  setText('stage-index', stageNumber(game.level));
  setText('stage-mode', `${game.mode.toUpperCase()} · STAGE ${stageNumber(game.level)} / ${STAGES.length}`);
  setText('stage-name', game.stage.name);
  setText('round-mode', `${game.mode === 'practice' ? 'PRACTICE' : 'STAGE'} ${stageNumber(game.level)}`);
  setText('round-name', game.stage.name);
  for (const id of ['title-sound', 'round-sound']) {
    setText(id, audio.muted ? 'Sound off' : 'Sound on');
    byId(id).setAttribute('aria-pressed', String(audio.muted));
    byId(id).setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  }
  byId('sweet-band').style.left = `${(SHOT.sweetCenter - game.sweetWidth / 2) * 100}%`;
  byId('sweet-band').style.width = `${game.sweetWidth * 100}%`;
  byId('hud').querySelector('[data-action="pause"]').hidden = game.phase !== 'playing';
  refreshHud();
}

function sheetHeader(name, close = true) {
  return `<div class="sheet-head"><h2 id="sheet-title">${name}</h2>${close ? '<button class="close" data-ui="close" aria-label="Close">×</button>' : ''}</div>`;
}

function switcher(label, options, selected, attribute) {
  return `<div class="switch" role="group" aria-label="${label}">${options.map(([value, name]) =>
    `<button ${attribute}="${value}" aria-pressed="${selected === value}">${name}</button>`).join('')}</div>`;
}

function stageSheet() {
  const rows = STAGES.map((stage, i) => {
    const record = game.profile.records[i];
    return `<button class="list-row" data-stage="${i}" aria-current="${i === game.level}">
      <span class="row-index">${stageNumber(i)}</span><span class="row-name">${stage.name}</span>
      <span class="row-value">${record ? `${record.stars}/3 stars` : `${stage.gems.length} crystals`}</span></button>`;
  }).join('');
  return sheetHeader('Choose a stage') + switcher('Game mode',
    [['challenge', 'Challenge'], ['practice', 'Practice']], game.mode, 'data-mode') +
    `<p>${game.mode === 'challenge' ? 'Clear a stage to earn coins and stars.' : 'Take unlimited shots to learn each stage.'}</p>
    <div class="sheet-scroll stage-list">${rows}</div>`;
}

function shopSheet() {
  const skins = shopTab === 'skins';
  const rows = skins ? SKINS.map((skin, i) => {
    const equipped = game.profile.selected === i;
    return `<button class="list-row" data-skin="${i}" aria-current="${equipped}">
      <span class="swatch" style="--swatch:linear-gradient(140deg,${skin.colors.join(',')})" aria-hidden="true"></span>
      <span class="row-name">${skin.name}${skin.animation ? '<small>Animated theme</small>' : ''}</span>
      <span class="row-value">${equipped ? 'Equipped' : game.profile.owned.includes(i) ? 'Equip' : `${skin.cost} coins`}</span></button>`;
  }) : UPGRADES.map(upgrade => {
    const rank = game.profile.upgrades[upgrade.id];
    const cost = upgrade.costs[rank];
    return `<button class="list-row" data-upgrade="${upgrade.id}" ${cost === undefined ? 'disabled' : ''}>
      <span class="row-index">${rank}/${upgrade.costs.length}</span><span class="row-name">${upgrade.name}<small>${upgrade.description}</small></span>
      <span class="row-value">${cost === undefined ? 'Max rank' : `${cost} coins`}</span></button>`;
  });
  return sheetHeader('Prism Shop') + switcher('Shop items', [['skins', 'Skins'], ['upgrades', 'Upgrades']], shopTab, 'data-shop-tab') +
    `<p>Balance · ${game.profile.coins} coins</p><div class="sheet-scroll shop-list">${rows.join('')}</div>`;
}

function resultSheet() {
  const won = game.phase === 'victory';
  const next = won && game.level < STAGES.length - 1;
  const heading = won ? (next ? 'Stage clear' : 'Full Spectrum clear') : 'Out of shots';
  const message = won
    ? game.mode === 'practice' ? 'Practice complete.' : `<span class="medal">${game.stars} / 3 STARS</span>`
    : `${game.remaining} ${game.remaining === 1 ? 'crystal' : 'crystals'} left. Aim for a chain to clear more with one shot.`;
  return sheetHeader(heading, false) + `<p>${message}</p>
    <div class="result-grid"><div><small>SCORE</small><strong>${game.score}</strong></div>
      <div><small>COINS</small><strong>+${game.earned}</strong></div>
      <div><small>BEST CHAIN</small><strong>${game.bestChain}×</strong></div></div>
    <div class="sheet-actions">
      <button class="primary" data-action="${next ? 'next_level' : 'restart'}">${next ? 'Next stage' : 'Play again'}</button>
      ${next ? '<button class="secondary" data-action="restart">Replay</button>' : ''}
      <button class="secondary" data-action="menu">Stages</button>
    </div>`;
}

function openPanel(name, preserve = false) {
  const lastControl = preserve ? document.activeElement?.dataset : null;
  const scroll = preserve ? sheet.querySelector('.sheet-scroll')?.scrollTop ?? 0 : 0;
  if (!panel) returnFocus = document.activeElement;
  panel = name;
  if (name === 'stages') sheet.innerHTML = stageSheet();
  else if (name === 'shop') sheet.innerHTML = shopSheet();
  else if (name === 'paused') sheet.innerHTML = sheetHeader('Paused', false) + `<p>${game.stage.name} · ${game.remaining} crystals left</p>
    <div class="sheet-actions"><button class="primary" data-action="resume">Resume</button><button class="secondary" data-action="restart">Restart</button><button class="secondary" data-action="menu">Stages</button></div>`;
  else sheet.innerHTML = resultSheet();
  overlay.hidden = false;
  title.inert = hud.inert = true;
  const scroller = sheet.querySelector('.sheet-scroll');
  if (scroller) {
    scroller.scrollTop = scroll;
    if (!preserve && name === 'stages') scroller.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }
  const controls = [...sheet.querySelectorAll('button:not(:disabled)')];
  const match = lastControl && controls.find(control => Object.entries(lastControl).some(([id, value]) => control.dataset[id] === value));
  (match || sheet.querySelector('.primary') || sheet.querySelector('.close') || sheet).focus({ preventScroll: true });
}

function closePanel(restoreFocus = true) {
  if (!panel) return;
  panel = '';
  overlay.hidden = true;
  title.inert = hud.inert = false;
  if (restoreFocus && returnFocus?.isConnected && returnFocus.getClientRects().length) returnFocus.focus({ preventScroll: true });
  returnFocus = null;
  clearTimeout(noticeTimer);
  byId('notice').hidden = true;
}

function syncPhase() {
  if (shownPhase === game.phase) return;
  shownPhase = game.phase;
  resultDelay = 0;
  if (game.phase === 'paused') openPanel('paused');
  else if (game.phase === 'victory' || game.phase === 'gameover') {
    resultDelay = reduced.matches ? .01 : .46;
  } else closePanel();
  refresh();
}

function clearInput() {
  if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  pointer = null;
  keyboardCharging = false;
  audio.charge(0, false);
}

function sendAction(action) {
  const name = typeof action === 'string' ? action : action?.action ?? action?.type;
  if (!game.action(action)) return false;
  if (['start', 'restart', 'next_level', 'menu', 'pause', 'resume', 'cancel'].includes(name)) clearInput();
  syncPhase();
  if (['start', 'restart', 'next_level', 'stage', 'mode', 'skin', 'upgrade'].includes(name)) refresh();
  return true;
}

function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try { results[name] = { pass: Boolean(test()), detail }; }
    catch (error) { results[name] = { pass: false, detail: error.message }; }
  }
  function fire(test, angle = 0, power = SHOT.sweetCenter) {
    test.action({ action: 'charge', angle });
    if (power) test.step(power * SHOT.rise);
    test.action('release');
    for (let i = 0; i < 190 && test.ball; i++) test.step(1 / 120);
  }
  function direct(test, x, y) {
    fire(test, Math.atan2(x - FIELD.launchX, FIELD.launchY - y));
  }
  check('stage_catalog', 'Ten distinct layouts, 23 unlocks and six animated themes.', () =>
    STAGES.length === 10 && new Set(STAGES.map(stage => stage.name)).size === 10 &&
    SKINS.length === 24 && SKINS.filter(skin => skin.animation).length === 6 &&
    STAGES.every(stage => stage.gems.every(gem => gem.x - gem.drift > FIELD.left &&
      gem.x + gem.drift < FIELD.right && gem.y - gem.bob > FIELD.ceiling)));
  check('live_clock', 'Sampling stats never changes the tick, and paused steps stay frozen.', () => {
    const test = new PrismGame();
    test.step(.01);
    if (test.stats().tick !== 0) return false;
    test.action('start');
    test.step(.01);
    test.action('pause');
    test.step(.01);
    if (test.stats().tick !== 1 || test.stats().tick !== 1 || test.state().phase !== 'paused') return false;
    test.action('resume');
    test.step(.01);
    return test.stats().tick === 2 && test.state().phase === 'playing';
  });
  check('timed_release', 'A perfect release pierces two aligned crystals and awards a chain bonus.', () => {
    const test = new PrismGame();
    test.action({ action: 'stage', level: 1 });
    test.action('start');
    fire(test);
    return test.perfects === 1 && test.cleared === 2 && test.bestChain === 2 && test.score === 350 && test.earned === 8;
  });
  check('ricochet', 'A steep shot rebounds off a side rail.', () => {
    let banks = 0;
    const test = new PrismGame(null, event => { if (event === 'bank') banks++; });
    test.action('start');
    fire(test, 1.22);
    return banks > 0;
  });
  check('round_progression', 'Clearing a stage records coins and stars and opens the next layout.', () => {
    const test = new PrismGame();
    test.action('start');
    for (const target of test.targets) direct(test, target.x, target.y);
    const outcome = test.state();
    return outcome.result === 'win' && test.profile.records[0]?.stars === 3 && test.earned > 12 &&
      test.action('next_level') && test.stats().level === 2 && test.state().result === null;
  });
  check('loss_and_restart', 'Empty shots end the round; restarting restores the shot budget.', () => {
    const test = new PrismGame();
    test.action('start');
    for (let i = 0; i < STAGES[0].shots; i++) fire(test, 0, 0);
    return test.state().result === 'loss' && test.action('restart') &&
      test.shots === STAGES[0].shots && test.fired === 0 && test.state().phase === 'playing';
  });
  check('economy_and_practice', 'Theme and upgrade purchases persist; practice spends no shots or coins.', () => {
    let stored;
    const test = new PrismGame({ coins: 200 }, () => {}, profile => { stored = structuredClone(profile); });
    if (!test.action({ action: 'skin', id: 18 }) || !test.action({ action: 'upgrade', id: 'reserve' })) return false;
    const restored = new PrismGame(stored);
    test.action({ action: 'mode', mode: 'practice' });
    test.action('start');
    fire(test);
    return test.cleared === 1 && test.shots === STAGES[0].shots + 1 && test.earned === 0 &&
      restored.profile.coins === 40 && restored.skin.animation === 'ribbons' && restored.profile.upgrades.reserve === 1;
  });
  return results;
}

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

function notify(message) {
  const notice = byId('notice');
  notice.textContent = message;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 1600);
}

frame.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  audio.unlock();
  const data = button.dataset;
  if (data.action) {
    sendAction(data.action);
    if (data.action === 'menu') openPanel('stages');
  }
  else if (data.ui === 'stages' || data.ui === 'shop') openPanel(data.ui);
  else if (data.ui === 'close') closePanel();
  else if (data.ui === 'sound') {
    audio.toggle();
    save();
    refresh();
  } else if (data.stage !== undefined) {
    sendAction({ action: 'stage', level: Number(data.stage) });
    closePanel();
  } else if (data.mode) {
    sendAction({ action: 'mode', mode: data.mode });
    openPanel('stages', true);
  } else if (data.shopTab) {
    shopTab = data.shopTab;
    openPanel('shop', true);
  } else if (data.skin !== undefined || data.upgrade) {
    const accepted = data.upgrade ? sendAction({ action: 'upgrade', id: data.upgrade })
      : sendAction({ action: 'skin', id: Number(data.skin) });
    if (accepted) openPanel('shop', true);
    else notify('Play a challenge to earn more coins.');
  }
});

overlay.addEventListener('click', event => {
  if (event.target === overlay && ['stages', 'shop'].includes(panel)) closePanel();
});

function position(event) {
  const bounds = canvas.getBoundingClientRect();
  return { x: (event.clientX - bounds.left) / bounds.width * FIELD.width,
    y: (event.clientY - bounds.top) / bounds.height * FIELD.height };
}

canvas.addEventListener('pointerdown', event => {
  if (pointer !== null || keyboardCharging || event.button !== 0 || game.phase !== 'playing') return;
  event.preventDefault();
  audio.unlock();
  if (sendAction({ action: 'charge', ...position(event) })) {
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
  }
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointer) sendAction({ action: 'aim', ...position(event) });
});
canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer) return;
  pointer = null;
  sendAction({ action: 'aim', ...position(event) });
  sendAction('release');
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (event.pointerId === pointer) sendAction('cancel');
  });
}

document.addEventListener('keydown', event => {
  if (panel && event.key === 'Tab') {
    const controls = [...sheet.querySelectorAll('button:not(:disabled)')];
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    return;
  }
  if (event.key === 'Escape') {
    if (panel === 'stages' || panel === 'shop') closePanel();
    else if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
    return;
  }
  if (game.phase !== 'playing' || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    if (pointer === null) sendAction({ action: 'aim', angle: game.angle + (event.key === 'ArrowLeft' ? -.055 : .055) });
  } else if (event.code === 'Space' && !event.target.closest('button')) {
    event.preventDefault();
    if (event.repeat || pointer !== null) return;
    audio.unlock();
    keyboardCharging = sendAction('charge');
  }
});
document.addEventListener('keyup', event => {
  if (event.code === 'Space' && keyboardCharging) {
    event.preventDefault();
    keyboardCharging = false;
    sendAction('release');
  }
});
window.addEventListener('blur', () => {
  if (pointer !== null || keyboardCharging) sendAction('cancel');
});
document.addEventListener('visibilitychange', () => {
  previous = undefined;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function frameLoop(now) {
  const dt = previous === undefined ? 0 : Math.min(.033, Math.max(0, (now - previous) / 1000));
  previous = now;
  if (game.phase !== 'paused') clock += dt;
  if (game.phase === 'playing') game.step(dt);
  syncPhase();
  if (resultDelay > 0) {
    resultDelay -= dt;
    if (resultDelay <= 0) openPanel('result');
  }
  if (!hud.hidden) refreshHud();
  audio.charge(game.power, game.phase === 'playing' && game.charging);
  renderer.draw(game, clock, dt);
  requestAnimationFrame(frameLoop);
}

syncPhase();
requestAnimationFrame(frameLoop);
bootstrapGameSdk('prism-ucd');
