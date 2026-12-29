import { bootstrapGameSdk } from './sdk.js';
import { COSTS, HEIGHT, HEROES, LEVELS, MODES, STARTING_HEALTH, WIDTH } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { BattleAudio } from './audio.js';

const game = new Game();
const audio = new BattleAudio();
let picked = null;
let slot = null;
let notice = '';
let previousPhase;
let lastChoice = '';
let lastWave = '';
let lastStage;
let overlayAction = 'resume';

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction: (action) => dispatch(action),
  runSelfTests,
};

const $ = (id) => document.getElementById(id);
const canvas = $('field');
const renderer = new Renderer(canvas);
const modeButtons = [...document.querySelectorAll('[data-mode]')];
const padButtons = [];
const speaker = $('sound').appendChild(document.createElement('canvas'));
speaker.width = speaker.height = 44;
speaker.setAttribute('aria-hidden', 'true');

function drawSpeaker() {
  const ctx = speaker.getContext('2d');
  ctx.clearRect(0, 0, 44, 44);
  ctx.fillStyle = '#f4c678';
  ctx.beginPath();
  ctx.moveTo(7, 17); ctx.lineTo(13, 17); ctx.lineTo(22, 10);
  ctx.lineTo(22, 34); ctx.lineTo(13, 27); ctx.lineTo(7, 27); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#f4c678';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  if (audio.muted) {
    ctx.moveTo(28, 16); ctx.lineTo(37, 28); ctx.moveTo(37, 16); ctx.lineTo(28, 28);
  } else {
    ctx.arc(21, 22, 8, -.72, .72);
    ctx.moveTo(31, 13);
    ctx.quadraticCurveTo(40, 22, 31, 31);
  }
  ctx.stroke();
}

function showBattleMessage(message) {
  notice = message;
  renderHUD();
}

function selectPad(index) {
  if (game.phase !== 'playing') return;
  slot = index;
  notice = '';
  if (game.heroes[index]) picked = null;
  else if (picked) placeHero(index, picked);
  renderHUD();
}

function placeHero(index, kind) {
  if (dispatch({ type: 'deploy', slot: index, kind })) {
    picked = null;
    notice = HEROES[kind].name + ' deployed.';
  } else {
    notice = 'You need ' + HEROES[kind].price + ' gold to deploy this hero.';
  }
}

function chooseHero(kind) {
  if (game.phase !== 'playing') return;
  if (picked === kind) {
    picked = null;
  } else {
    picked = kind;
    if (slot !== null && !game.heroes[slot]) placeHero(slot, kind);
  }
  renderHUD();
}

function dispatch(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const accepted = game.action(action);
  if (accepted) {
    if (['start', 'restart', 'title', 'select_level', 'next_level'].includes(type)) {
      picked = null;
      slot = null;
      renderer.clear();
      notice = '';
    }
    if (type === 'start_wave' || type === 'primary' || type === 'tap') notice = '';
    renderHUD();
  }
  return accepted;
}

function buildStage() {
  lastStage = game.stage;
  const chapter = 'Stage ' + String(game.level + 1).padStart(2, '0');
  $('stage-number').textContent = chapter + ' / ' + LEVELS.length;
  $('stage-name').textContent = game.stage.name;
  $('stage-subtitle').textContent = game.stage.subtitle;
  $('battle-stage').textContent = chapter + ' · ' + MODES[game.mode].name;
  $('battle-name').textContent = game.stage.name;
  $('previous').disabled = game.level === 0;
  $('next').disabled = game.level === LEVELS.length - 1;
  $('sites').replaceChildren(...game.stage.pads.map((pad, i) => {
    const button = document.createElement('button');
    button.className = 'site';
    button.type = 'button';
    button.style.left = (pad.x * 100 / WIDTH) + '%';
    button.style.top = ((pad.y - 4) * 100 / HEIGHT) + '%';
    padButtons[i] = button;
    button.addEventListener('click', () => { audio.unlock(); selectPad(i); });
    return button;
  }));
}

function card({ title, detail, price, color, kind, selected, select }) {
  const button = document.createElement(select ? 'button' : 'div');
  button.className = 'shop-button';
  if (color) button.style.setProperty('--accent', color);
  if (kind) button.dataset.kind = kind;
  if (selected) button.dataset.picked = '';
  if (select) {
    button.type = 'button';
    button.disabled = price > game.gold;
    button.addEventListener('click', () => { audio.unlock(); select(); });
    if (kind) button.setAttribute('aria-pressed', String(Boolean(selected)));
  } else button.classList.add('info');
  const name = document.createElement('strong');
  name.textContent = title;
  const description = document.createElement('small');
  description.textContent = detail;
  button.append(name, description);
  if (price) {
    const cost = document.createElement('b');
    cost.textContent = price + ' G';
    button.append(cost);
  }
  return button;
}

function updateShop() {
  const hero = game.heroes[slot];
  const signature = [game.level, game.gold, slot, picked, hero?.kind, hero?.rank, hero?.branch].join('|');
  if (signature === lastChoice) return;
  lastChoice = signature;
  const shop = $('shop');
  const focused = [...shop.children].indexOf(document.activeElement);
  if (hero) {
    const base = HEROES[hero.kind];
    const cards = [card({
      title: base.name, color: base.color, kind: hero.kind,
      detail: hero.branch === null ? 'Rank ' + (hero.rank + 1) : base.branches[hero.branch].name,
    })];
    const upgrade = (branch) => {
      if (dispatch({ type: 'upgrade', slot, branch })) showBattleMessage('Upgrade applied.');
    };
    if (hero.rank === 0) cards.push(card({ title: 'Train', detail: 'Raise damage and range', price: COSTS.train, select: upgrade }));
    if (hero.rank === 1) base.branches.forEach((skill, branch) => cards.push(card({
      title: skill.name, detail: skill.detail, price: COSTS.specialize, select: () => upgrade(branch),
    })));
    if (hero.rank === 2) cards.push(card({ title: 'Mastery', detail: 'Strike harder and faster', price: COSTS.mastery, select: upgrade }));
    if (hero.rank === 3) cards.push(card({ title: 'Max rank', detail: hero.stats.damage + ' damage per strike' }));
    shop.replaceChildren(...cards);
  } else {
    shop.replaceChildren(...Object.entries(HEROES).map(([kind, base]) => card({
      title: base.name, detail: base.role, price: base.price, color: base.color, kind,
      selected: picked === kind, select: () => chooseHero(kind),
    })));
  }
  if (focused !== -1) shop.children[focused]?.focus();
}

function updateWave() {
  const waveState = [game.stage.waves.length, game.wave, game.activeWave].join('|');
  if (lastWave === waveState) return;
  lastWave = waveState;
  const nextWave = Math.min(game.stage.waves.length, game.wave + (game.activeWave ? 0 : 1));
  $('wave-label').textContent = (game.activeWave ? 'Wave ' : 'Next wave ') + nextWave + ' / ' + game.stage.waves.length;
  $('wave-pips').replaceChildren(...game.stage.waves.map((_, index) => {
    const pip = document.createElement('i');
    if (index + 1 === nextWave) pip.dataset.current = '';
    if (index < game.wave && (!game.activeWave || index + 1 < game.wave)) pip.dataset.complete = '';
    return pip;
  }));
  $('wave').textContent = game.activeWave ? 'Wave in progress' : 'Start wave ' + nextWave;
}

function renderHUD() {
  if (lastStage !== game.stage) buildStage();
  const title = game.phase === 'title';
  const overlay = ['paused', 'victory', 'gameover'].includes(game.phase);
  const phaseChanged = previousPhase !== game.phase;
  previousPhase = game.phase;
  $('game').dataset.phase = game.phase;
  $('title-screen').hidden = !title;
  $('battle').hidden = title;
  $('battle').inert = overlay;
  $('overlay').hidden = !overlay;
  modeButtons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.mode === game.mode)));
  $('battle-stage').textContent = 'Stage ' + String(game.level + 1).padStart(2, '0') + ' · ' + MODES[game.mode].name;
  if (title) return;

  $('gold').textContent = game.gold;
  $('health').textContent = game.health + ' / ' + STARTING_HEALTH;
  $('score').textContent = game.score.toLocaleString('en');
  updateWave();
  const empty = !game.heroes.some(Boolean);
  $('wave').disabled = empty || game.activeWave || game.wave >= game.stage.waves.length;
  padButtons.forEach((button, index) => {
    const hero = game.heroes[index];
    button.setAttribute('aria-label', hero ? HEROES[hero.kind].name + ' at site ' + (index + 1) : 'Deploy at site ' + (index + 1));
    button.setAttribute('aria-pressed', String(index === slot));
  });
  updateShop();
  const hint = notice || (picked ? 'Tap a free site to deploy ' + HEROES[picked].name + '.' :
    game.heroes[slot] ? 'Tap another site to change selection.' :
    slot !== null ? 'Choose a hero for this site.' :
    empty ? 'Choose a hero, then tap a marked site.' : 'Tap a hero to train or specialize.');
  if ($('hint').textContent !== hint) $('hint').textContent = hint;

  if (!overlay) {
    if (phaseChanged && document.activeElement === document.body) $('sites').querySelector('button')?.focus({ preventScroll: true, focusVisible: false });
    return;
  }
  const paused = game.phase === 'paused';
  const victory = game.phase === 'victory';
  const finalStage = game.level === LEVELS.length - 1;
  $('overlay-kicker').textContent = paused ? 'Battle paused' : victory ? 'Battle won' : 'Battle lost';
  $('overlay-heading').textContent = paused ? 'Hold position' : victory ? 'The gate stands' : 'The gate has fallen';
  $('overlay-detail').textContent = paused ? 'Your heroes await your command.' :
    game.score.toLocaleString('en') + ' points · ' + game.defeated + ' enemies defeated';
  $('overlay-main').textContent = paused ? 'Resume' : victory && !finalStage ? 'Next stage' : 'Play again';
  overlayAction = paused ? 'resume' : victory && !finalStage ? 'next_level' : 'restart';
  if (phaseChanged) $('overlay-main').focus({ preventScroll: true, focusVisible: false });
}

function openStage(offset) {
  dispatch({ type: 'select_level', level: game.level + offset });
}

$('previous').addEventListener('click', () => openStage(-1));
$('next').addEventListener('click', () => openStage(1));
modeButtons.forEach((button) => button.addEventListener('click', () => {
  dispatch({ type: 'select_level', level: game.level, mode: button.dataset.mode });
}));
$('play').addEventListener('click', () => { audio.unlock(); dispatch('start'); });
$('wave').addEventListener('click', () => { audio.unlock(); dispatch('start_wave'); });
$('pause').addEventListener('click', () => dispatch('pause'));
$('overlay-main').addEventListener('click', () => { audio.unlock(); dispatch(overlayAction); });
$('overlay-title').addEventListener('click', () => { dispatch('title'); $('play').focus(); });
$('sound').addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  $('sound').setAttribute('aria-pressed', String(audio.muted));
  $('sound').setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  drawSpeaker();
});
canvas.addEventListener('pointerdown', () => {
  if (game.phase !== 'playing') return;
  slot = null;
  notice = '';
  renderHUD();
});
document.addEventListener('keydown', (event) => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === 'Escape') dispatch(game.phase === 'paused' ? 'resume' : 'pause');
  if (game.phase === 'title' && event.key === 'ArrowLeft') openStage(-1);
  if (game.phase === 'title' && event.key === 'ArrowRight') openStage(1);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') dispatch('pause');
});

drawSpeaker();
renderHUD();
let lastFrame;
function frame(now) {
  const dt = Math.max(0, Math.min(.04, (now - (lastFrame ?? now)) / 1000));
  lastFrame = now;
  const tickPhase = game.phase;
  game.update(dt);
  if (game.events.length || tickPhase !== game.phase) {
    for (const event of game.events.splice(0)) {
      renderer.react(event);
      audio.react(event);
      if (event.type === 'clear') notice = 'Wave clear. +' + event.bonus + ' gold to prepare.';
    }
    renderHUD();
  }
  renderer.draw(game, game.phase === 'paused' ? 0 : dt, picked, slot);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('tower-defense-heroes');
