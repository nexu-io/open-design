import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { CATS, EVOLUTIONS, RULES, STAGES, STORAGE_SLOT, WORLD } from './config.js';
import { clamp, Game, normalizeProgress } from './game.js';
import { Renderer } from './renderer.js';
import { CatAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('field');
const icons = {
  paw: '<ellipse cx="6" cy="9" rx="2" ry="3"/><ellipse cx="10" cy="5" rx="2" ry="3"/><ellipse cx="15" cy="5" rx="2" ry="3"/><ellipse cx="19" cy="9" rx="2" ry="3"/><path d="M12.5 10c3 0 7 5 7 7.5 0 4-4 3-7 2-3 1-7 2-7-2 0-2.5 4-7.5 7-7.5Z"/>',
  fish: '<path d="M3 11.8c3-5.2 9-7.4 14-2.4l4-3v11l-4-2.9C12 20 6 17.5 3 12Z"/><circle cx="8" cy="11" r="1.2" fill="#211631"/>',
  heart: '<path d="M12 21 3.4 12.6C-1 7.8 5.4 1 10.2 5.3L12 7l1.8-1.7C18.5 1 25 7.8 20.6 12.6Z"/>',
  claw: '<path d="M4 17 11 4l2 1-6 14Zm6 3 7-14 2 1-6 14Zm6 0 5-10 2 1-4 10Z"/>',
  sound: '<path d="M3 9h4l5-4v14l-5-4H3Z"/><path d="M15 9c2 1 2 5 0 6m3-9c4 3 4 9 0 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  mute: '<path d="M3 9h4l5-4v14l-5-4H3Z"/><path d="m16 9 5 6m0-6-5 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  pause: '<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/>',
  left: '<path d="m14.5 6-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>',
  right: '<path d="m9.5 6 6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>',
  play: '<path d="M7 4a1 1 0 0 1 1.5-.9l13 8a1 1 0 0 1 0 1.8l-13 8A1 1 0 0 1 7 20Z"/>',
  bolt: '<path d="M13 1 4 14h7l-1 9L21 9h-8z"/>',
  orbit: '<ellipse cx="12" cy="12" rx="10" ry="5" transform="rotate(-32 12 12)" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3.8"/>',
  pulse: '<path d="M2 13h5l3-8 4 14 3-6h5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  star: '<path d="m12 1 2.8 7 7.5.6-5.8 5 1.8 7.4-6.3-4-6.3 4 1.8-7.4-5.8-5 7.5-.6z"/>',
};
const icon = name => '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' + icons[name] + '</svg>';
for (const node of document.querySelectorAll('[data-icon]')) node.innerHTML = icon(node.dataset.icon);

function loadProgress() {
  try { return JSON.parse(sdkStorage.getItem(STORAGE_SLOT)); }
  catch { return null; }
}

function saveProgress(progress) {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(progress)); }
  catch { /* Progress remains available in memory for this session. */ }
}

const game = new Game(loadProgress(), saveProgress);
const audio = new CatAudio(game.progress.muted);
const renderer = new Renderer(canvas);
const keys = new Set();
const directions = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, up: { x: 0, y: -1 }, down: { x: 0, y: 1 } };
let stick = null;
let remoteMove = { x: 0, y: 0 };
let roster = false;
let usedInput = false;
let lastView = '';
let lastHud = '';

function movement() {
  if (stick) return { x: stick.dx, y: stick.dy };
  const down = (...values) => Number(values.some(value => keys.has(value)));
  const x = down('ArrowRight', 'KeyD') - down('ArrowLeft', 'KeyA');
  const y = down('ArrowDown', 'KeyS') - down('ArrowUp', 'KeyW');
  return x || y ? { x, y } : remoteMove;
}

function resetInput() {
  keys.clear();
  const previous = stick;
  stick = null;
  if (previous && canvas.hasPointerCapture(previous.id)) canvas.releasePointerCapture(previous.id);
  remoteMove = { x: 0, y: 0 };
}

function button(label, callback, className = 'secondary') {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  element.className = className;
  element.addEventListener('click', callback);
  return element;
}

function choice(name, description, glyph, badge, callback, color = 'gold', cat) {
  const element = button('', callback, 'choice');
  const picture = document.createElement('span');
  picture.className = 'choice-icon';
  picture.style.color = 'var(--' + color + ')';
  if (cat && renderer.cats[cat.id]?.complete && renderer.cats[cat.id].naturalWidth) {
    const asset = document.createElement('img');
    asset.src = renderer.cats[cat.id].src;
    asset.alt = '';
    asset.className = 'cat-icon';
    picture.append(asset);
  } else picture.innerHTML = icon(glyph);
  const words = document.createElement('span');
  const title = document.createElement('strong');
  const detail = document.createElement('small');
  title.textContent = name;
  detail.textContent = description;
  words.append(title, detail);
  const badgeNode = document.createElement('em');
  badgeNode.textContent = badge;
  element.append(picture, words, badgeNode);
  return element;
}

function updateMenu() {
  const index = game.stageIndex;
  byId('stage-number').textContent = 'STAGE ' + String(index + 1).padStart(2, '0') + ' / ' + STAGES.length;
  byId('stage-name').textContent = game.stage.name;
  byId('side-stage').textContent = game.stage.name;
  byId('side-detail').textContent = game.stage.subtitle;
  byId('wallet').textContent = game.progress.fish;
  byId('prev-stage').disabled = index === 0;
  byId('next-stage').disabled = index === STAGES.length - 1;
  byId('sound').innerHTML = icon(game.progress.muted ? 'mute' : 'sound');
  byId('sound').setAttribute('aria-label', game.progress.muted ? 'Unmute sound' : 'Mute sound');
}

function updateView(force = false) {
  const mode = roster ? 'roster' : game.pauseReason || game.phase;
  if (!force && mode === lastView) return;
  const old = lastView;
  lastView = mode;
  const modal = !['title', 'playing'].includes(mode);
  byId('title-screen').hidden = game.phase !== 'title';
  byId('hud').hidden = game.phase === 'title';
  byId('pause').hidden = game.phase !== 'playing';
  byId('dialog').hidden = !modal;
  byId('dialog').setAttribute('role', 'dialog');
  byId('dialog').setAttribute('aria-modal', 'true');
  for (const id of ['title-screen', 'hud', 'sound']) byId(id).inert = modal;
  updateMenu();
  if (!modal) {
    if (old && game.phase === 'title') byId(old === 'roster' ? 'open-cats' : 'play').focus({ preventScroll: true });
    return;
  }
  resetInput();
  const panel = byId('choices');
  const setDialog = (glyph, label, title, description) => {
    byId('dialog-icon').innerHTML = icon(glyph);
    byId('dialog-label').textContent = label;
    byId('dialog-title').textContent = title;
    byId('dialog-text').textContent = description;
  };
  panel.replaceChildren();
  if (mode === 'roster') {
    setDialog('paw', game.progress.fish + ' FISH', 'Cat roster', 'Earn fish in the arena to recruit new cats.');
    for (const cat of CATS) {
      const unlocked = game.progress.unlocked.includes(cat.id);
      const selected = game.progress.cat === cat.id;
      const row = choice(cat.name, cat.perk, 'paw', selected ? 'Selected' : unlocked ? 'Equip' : cat.cost + ' fish', () => {
        if (game.selectCat(cat.id)) {
          audio.play('pick');
          updateView(true);
        }
      }, 'pink', cat);
      row.disabled = selected || (!unlocked && game.progress.fish < cat.cost);
      panel.append(row);
    }
    panel.append(button('Back', () => { roster = false; updateView(); }));
  } else if (mode === 'manual') {
    setDialog('pause', game.stage.name.toUpperCase(), 'Paws for a moment', 'Your run is paused.');
    panel.append(button('Resume', () => sendAction('resume'), 'primary'), button('Restart', () => sendAction('restart')), button('Main menu', () => sendAction('title')));
  } else if (mode === 'upgrade') {
    setDialog('star', 'LEVEL ' + game.level, 'Pick a power-up', 'Choose one upgrade to get back into the arena.');
    for (const upgrade of game.offer) {
      const rank = game.mods[upgrade.id] || 0;
      const evolution = rank === 3 && EVOLUTIONS[upgrade.id];
      panel.append(choice(evolution || upgrade.name, upgrade.descriptions[rank], upgrade.glyph, evolution ? 'Evolve' : rank ? 'Rank ' + (rank + 1) : 'New', () => sendAction({ type: 'upgrade', id: upgrade.id }), upgrade.color));
    }
  } else {
    const win = mode === 'victory';
    setDialog(win ? 'star' : 'fish', win ? 'STAGE CLEAR' : 'RUN OVER', win ? 'The swarm is gone!' : 'Out of paws', game.score.toLocaleString() + ' points · ' + game.kills + ' foes · +' + game.reward + ' fish');
    if (win && game.stageIndex < STAGES.length - 1) panel.append(button('Next stage', () => sendAction('next_level'), 'primary'));
    panel.append(button('Play again', () => sendAction('restart'), win && game.stageIndex < STAGES.length - 1 ? 'secondary' : 'primary'), button('Main menu', () => sendAction('title')));
  }
  byId('dialog-title').focus({ preventScroll: true });
}

const clock = seconds => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
function updateHud() {
  if (game.phase === 'title' || !game.player) return;
  const hp = Math.ceil(100 * game.player.hp / game.player.maxHp);
  const xp = Math.min(100, Math.ceil(100 * game.xp / game.xpTarget));
  const time = Math.max(0, Math.ceil(game.stage.time - game.time));
  const boss = game.foes.find(foe => foe.kind === 'boss');
  const bossHp = boss ? Math.ceil(100 * boss.hp / boss.maxHp) : 0;
  const dashLeft = Math.ceil(game.player.dashWait);
  const hint = !usedInput && game.time < 7;
  const snapshot = [hp, xp, time, game.kills, game.level, bossHp, dashLeft, hint].join('|');
  if (snapshot === lastHud) return;
  lastHud = snapshot;
  byId('health-fill').style.transform = 'scaleX(' + hp / 100 + ')';
  byId('health-meter').setAttribute('aria-valuenow', hp);
  byId('xp-fill').style.transform = 'scaleX(' + xp / 100 + ')';
  byId('xp-meter').setAttribute('aria-valuenow', xp);
  byId('time').textContent = boss ? 'BOSS' : clock(time);
  byId('wave').textContent = boss ? 'FINAL WAVE' : game.time < game.stage.time * .5 ? 'SURVIVE' : 'SWARMING';
  byId('kills').textContent = game.kills;
  byId('level').textContent = 'LV ' + game.level;
  byId('boss-health').hidden = !boss;
  byId('boss-name').textContent = game.stage.boss;
  byId('boss-fill').style.transform = 'scaleX(' + bossHp / 100 + ')';
  byId('dash').disabled = dashLeft > 0;
  byId('dash').querySelector('small').textContent = dashLeft ? String(dashLeft) + 's' : 'DASH';
  byId('move-hint').hidden = !hint;
}

function start() {
  roster = false;
  lastHud = '';
  usedInput = false;
  resetInput();
  audio.unlock();
  game.start();
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  let success = true;
  switch (type) {
    case 'start':
    case 'play':
      if (game.phase !== 'title') return false;
      start();
      break;
    case 'restart': start(); break;
    case 'next_level':
      if (!game.setStage(game.stageIndex + 1)) return false;
      start();
      break;
    case 'select_stage':
      if (game.phase !== 'title') return false;
      success = game.setStage(action.index);
      if (success) updateMenu();
      break;
    case 'pause': success = game.pause(); break;
    case 'resume': success = game.resume(); break;
    case 'title': roster = false; resetInput(); game.title(); break;
    case 'dash': {
      const move = movement();
      success = game.dash(move.x || move.y ? move : game.player?.heading);
      break;
    }
    case 'upgrade': success = game.takeUpgrade(action.id); break;
    case 'stop':
      remoteMove = { x: 0, y: 0 };
      break;
    case 'move': {
      if (game.phase !== 'playing') return false;
      const dx = action.x ?? action.dx ?? 0;
      const dy = action.y ?? action.z ?? action.dy ?? action.dz ?? 0;
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
      remoteMove = { x: clamp(dx, -1, 1), y: clamp(dy, -1, 1) };
      usedInput ||= Boolean(dx || dy);
      break;
    }
    default:
      if (game.phase !== 'playing' || !Object.hasOwn(directions, type)) return false;
      remoteMove = directions[type];
      usedInput = true;
  }
  if (success) updateView();
  return success;
}

function getState() {
  const phase = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' }[game.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.player?.x ?? 0, z: game.player?.y ?? 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function runSelfTests() {
  const run = (name, detail, check) => {
    try { return [name, { pass: Boolean(check()), detail }]; }
    catch (error) { return [name, { pass: false, detail: String(error.message) }]; }
  };
  const fresh = progress => new Game(progress, () => {}, () => .41);
  return Object.fromEntries([
    run('initialState', 'Ten stages launch from a clean title state.', () => {
      const test = fresh();
      const idle = test.phase === 'title' && test.tick === 0 && !test.player;
      test.start();
      return idle && STAGES.length === 10 && test.player.hp === 100 && test.level === 1;
    }),
    run('movementAndPause', 'Live movement advances a tick, and a pause freezes it.', () => {
      const test = fresh();
      test.start();
      const x = test.player.x;
      test.step(1 / 60, { x: 1, y: 0 });
      test.pause();
      test.step(1 / 60);
      return test.tick === 1 && test.player.x > x && test.resume();
    }),
    run('dashCooldown', 'Dash grants brief protection and consumes its cooldown.', () => {
      const test = fresh();
      test.start();
      return test.dash() && test.player.invulnerable > 0 && !test.dash();
    }),
    run('weaponsAndXp', 'A live shot downs a foe and its nearby gem grants XP.', () => {
      const test = fresh();
      test.start();
      const foe = test.spawn('puff', test.player.x + 20, test.player.y);
      for (let i = 0; i < 10; i++) test.step(1 / 60);
      return foe.hp <= 0 && test.kills === 1 && test.score > 0 && test.xp === 1;
    }),
    run('evolution', 'A rank-three weapon offers and applies its evolution.', () => {
      const test = fresh();
      test.start();
      test.mods.claw = 3;
      test.xp = test.xpTarget;
      test.step(1 / 60);
      return test.phase === 'paused' && test.offer.length === 3 && test.takeUpgrade('claw') && test.mods.claw === 4;
    }),
    run('bossAndRewards', 'Beating the boss grants fish once; loss grants a smaller reward.', () => {
      const test = fresh();
      test.start();
      test.time = test.stage.time;
      test.step(1 / 60);
      const boss = test.foes.find(foe => foe.kind === 'boss');
      if (!boss) return false;
      test.hit(boss, boss.hp);
      const earned = test.progress.fish;
      const won = test.phase === 'victory' && earned > test.stageIndex && test.progress.cleared === 1;
      test.finish(true);
      if (test.progress.fish !== earned) return false;
      test.start();
      test.player.hp = 1;
      test.spawn('puff', test.player.x, test.player.y);
      test.step(1 / 60);
      return won && test.phase === 'gameover' && test.progress.fish === earned + 1;
    }),
    run('rosterSave', 'An unlock charges once and survives save normalization.', () => {
      const test = fresh({ fish: 50 });
      return test.selectCat('banana') && test.selectCat('banana') && !test.selectCat('comet')
        && normalizeProgress(test.progress).cat === 'banana' && test.progress.fish === 26;
    }),
  ]);
}

window.__omGame = {
  getState,
  getStats: () => ({
    score: game.score ?? 0, level: game.level ?? 1, tick: game.tick, kills: game.kills ?? 0,
    stage: game.stageIndex + 1, fish: game.progress.fish, combo: game.combo ?? 0,
    time: game.time ?? 0, hp: game.player?.hp ?? 0, xp: game.xp ?? 0,
  }),
  sendAction,
  runSelfTests,
};

byId('play').onclick = () => sendAction('start');
byId('pause').onclick = () => sendAction('pause');
byId('dash').onclick = () => sendAction('dash');
byId('prev-stage').onclick = () => sendAction({ type: 'select_stage', index: game.stageIndex - 1 });
byId('next-stage').onclick = () => sendAction({ type: 'select_stage', index: game.stageIndex + 1 });
byId('open-cats').onclick = () => { audio.unlock(); roster = true; updateView(); };
byId('sound').onclick = () => {
  game.progress.muted = !game.progress.muted;
  audio.setMuted(game.progress.muted);
  saveProgress(game.progress);
  updateMenu();
};

const movementCodes = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && !event.repeat) {
    if (roster) { roster = false; updateView(); }
    else if (game.phase === 'playing') sendAction('pause');
    else if (game.pauseReason === 'manual') sendAction('resume');
  }
  if (game.phase === 'paused' && game.pauseReason === 'upgrade' && /^Digit[1-3]$/.test(event.code)) {
    const choice = game.offer[Number(event.code.at(-1)) - 1];
    if (choice) sendAction({ type: 'upgrade', id: choice.id });
  }
  if (game.phase !== 'playing') return;
  if (movementCodes.has(event.code)) {
    event.preventDefault();
    usedInput = true;
    keys.add(event.code);
  } else if (event.code === 'Space' && !event.target.closest?.('button')) {
    event.preventDefault();
    if (!event.repeat) sendAction('dash');
  }
});
window.addEventListener('keyup', event => keys.delete(event.code));

function point(event) {
  const bounds = canvas.getBoundingClientRect();
  return { x: (event.clientX - bounds.left) * WORLD.width / bounds.width, y: (event.clientY - bounds.top) * WORLD.height / bounds.height };
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || stick || event.button !== 0) return;
  audio.unlock();
  stick = { ...point(event), id: event.pointerId, dx: 0, dy: 0 };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== stick?.id) return;
  const next = point(event);
  const x = next.x - stick.x;
  const y = next.y - stick.y;
  const distance = Math.hypot(x, y);
  const radius = Math.max(28, distance);
  stick.dx = distance > 3 ? x / radius : 0;
  stick.dy = distance > 3 ? y / radius : 0;
  usedInput ||= distance > 8;
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => { if (stick?.id === event.pointerId) stick = null; });
}
window.addEventListener('blur', resetInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    resetInput();
    if (game.phase === 'playing') sendAction('pause');
  }
});
new ResizeObserver(() => renderer.resize()).observe(canvas);

updateView();
let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : clamp((now - previous) / 1000, 0, RULES.maxDt);
  previous = now;
  game.step(dt, movement());
  const events = game.events.splice(0);
  renderer.consume(events);
  for (const event of events) audio.play(event.type);
  updateView();
  updateHud();
  renderer.draw(game, dt, stick);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('d8ohrc6pdqmc73cvp23g-sv');
