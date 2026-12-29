import { bootstrapGameSdk } from './sdk.js';
import { RULES, SKILLS, STAGES, UPGRADES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
const audio = createAudio();
const byId = id => document.getElementById(id);
const renderer = createRenderer(byId('arena'));
const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

function sendAction(input) {
  const type = typeof input === 'string' ? input : input?.type ?? input?.action;
  const action = type === 'attack' ? 'strike' : type;
  const accepted = game.action(action, input?.level);
  if (accepted) syncHud();
  return accepted;
}

window.__omGame = {
  getState() {
    const { x, z } = game.state;
    const phase = phaseMap[game.state.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x, z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const { score, level, hp = 0, enemyHp = 0, tick, mana = 0, loot, combo = 0 } = game.state;
    return { score, level: level + 1, hp, enemyHp, tick, mana, loot, combo };
  },
  sendAction,
  runSelfTests,
};

const arena = byId('game');
const title = byId('title-screen');
const combat = byId('combat');
const command = combat.querySelector('.command');
const overlay = byId('overlay');
const overlayPrimary = byId('overlay-primary');
const dialog = byId('chapters');
const stagePicker = byId('choose-stage');
const sound = byId('sound');
const heroHealth = byId('hero-health');
const rivalHealth = byId('rival-health');
const heroBar = byId('hero-bar');
const rivalBar = byId('rival-bar');
const intent = byId('intent');
const windupTrack = byId('windup-track');
const windupBar = byId('windup-bar');
const manaCount = byId('mana-count');
const upgradeList = byId('upgrades');
const chapterLabel = byId('chapter');
const rivalName = byId('rival-name');
const number = index => String(index + 1).padStart(2, '0');

const skillList = byId('skills');
const skillButtons = Object.entries(SKILLS).map(([action, skill]) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'skill';
  button.dataset.action = action;
  button.style.setProperty('--skill', skill.color);
  button.setAttribute('aria-keyshortcuts', skill.key);
  const detail = skill.cost ? skill.cost + ' mana' : action === 'guard' ? 'Block hit' : '+1 mana';
  button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="' + skill.rune + '"/></svg>';
  const name = document.createElement('strong');
  const hint = document.createElement('small');
  name.textContent = skill.name;
  hint.textContent = detail;
  button.append(name, hint);
  skillList.append(button);
  return [button, skill];
});

const manaGems = Array.from({ length: RULES.maxMana }, () => document.createElement('i'));
byId('mana-gems').append(...manaGems);

const chapterList = byId('chapter-list');
const chapterButtons = STAGES.map((stage, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'chapter-row';
  button.dataset.level = index;
  const badge = document.createElement('span');
  badge.className = 'stage-number';
  badge.textContent = number(index);
  const caption = document.createElement('span');
  const name = document.createElement('strong');
  const story = document.createElement('small');
  name.textContent = stage.name;
  story.textContent = stage.story;
  caption.append(name, story);
  button.append(badge, caption);
  chapterList.append(button);
  return button;
});

const upgrades = Object.entries(UPGRADES).map(([id, upgrade]) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'upgrade';
  button.dataset.action = id;
  const label = document.createElement('span');
  const name = document.createElement('strong');
  const effect = document.createElement('small');
  const price = document.createElement('span');
  name.textContent = upgrade.name;
  effect.textContent = upgrade.detail;
  price.textContent = upgrade.cost + ' shards';
  label.append(name, effect);
  button.append(label, price);
  upgradeList.append(button);
  return [id, upgrade, button, price];
});

function setText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function setWidth(node, proportion) {
  const width = Math.round(proportion * 100) + '%';
  if (node.style.width !== width) node.style.width = width;
}

let previousPhase;
let previousStage;
function syncHud() {
  const s = game.state;
  const stage = STAGES[s.level];
  const changed = previousPhase !== s.phase;
  if (previousStage !== s.level) {
    previousStage = s.level;
    setText(byId('selected-number'), number(s.level));
    setText(byId('selected-stage'), stage.name);
    setText(chapterLabel, 'Chapter ' + number(s.level) + ' / ' + stage.name);
    setText(rivalName, stage.rival);
    chapterButtons.forEach((button, i) => button.setAttribute('aria-current', String(i === s.level)));
  }
  if (changed) {
    const focused = document.activeElement;
    const oldPhase = previousPhase;
    previousPhase = s.phase;
    title.hidden = s.phase !== 'title';
    combat.hidden = s.phase === 'title';
    command.hidden = s.phase !== 'playing';
    overlay.hidden = s.phase === 'title' || s.phase === 'playing';
    if (dialog.open && s.phase !== 'title') dialog.close();
    if (s.phase === 'title' && oldPhase) title.querySelector('[data-action="start"]').focus();
    if (s.phase === 'playing' && oldPhase && focused instanceof HTMLButtonElement && arena.contains(focused)) {
      skillButtons[0][0].focus();
    }
  }
  if (s.phase === 'title') return;

  setText(heroHealth, s.hp + ' / ' + s.maxHp);
  setText(rivalHealth, s.enemyHp + ' / ' + stage.hp);
  setWidth(heroBar, s.hp / s.maxHp);
  setWidth(rivalBar, s.enemyHp / stage.hp);
  intent.hidden = s.phase === 'victory' || s.phase === 'gameover';
  const warning = s.windup && s.phase === 'playing';
  intent.classList.toggle('danger', warning);
  windupTrack.hidden = !warning;
  if (warning) setWidth(windupBar, Math.min(1, s.enemyTime / RULES.windup));
  setText(intent, s.phase === 'paused' ? 'Duel paused' : warning ? stage.move + ' incoming • Guard or Frost'
    : s.guard > 0 ? 'Guard raised' : 'Watch your rival’s stance');
  setText(manaCount, s.mana + '/' + RULES.maxMana);
  manaGems.forEach((gem, i) => {
    const filled = i < s.mana;
    if (gem.classList.contains('filled') !== filled) gem.classList.toggle('filled', filled);
  });
  skillButtons.forEach(([button, skill]) => {
    const unavailable = String(s.phase !== 'playing' || s.cooldown > 0 || s.mana < skill.cost);
    if (button.getAttribute('aria-disabled') !== unavailable) button.setAttribute('aria-disabled', unavailable);
  });

  if (overlay.hidden) return;
  const won = s.phase === 'victory';
  const paused = s.phase === 'paused';
  const next = won && Boolean(STAGES[s.level + 1]);
  setText(byId('overlay-kicker'), paused ? 'INTERMISSION' : won ? 'CHAPTER ' + number(s.level) + ' CLEARED' : 'THE DUEL IS LOST');
  setText(byId('overlay-title'), paused ? 'Hold your blade' : next ? 'Rival vanquished' : won ? 'The crown is yours' : 'Champion fallen');
  setText(byId('overlay-detail'), paused ? 'Your duel will resume from this moment.' : next
    ? '+' + s.reward + ' shards earned. ' + s.loot + ' available to spend.'
    : won ? 'The Sovereign yields. Final score ' + s.score + '.' : stage.rival + ' holds the arena. Try again from your starting chapter.');
  upgradeList.hidden = !next;
  if (next) {
    for (const [id, upgrade, button, price] of upgrades) {
      const capped = id === 'focus' && RULES.mana + s.ranks.focus >= RULES.maxMana;
      button.disabled = capped || s.loot < upgrade.cost;
      setText(price, capped ? 'Maxed' : upgrade.cost + ' shards');
    }
  }
  setText(overlayPrimary, paused ? 'RESUME' : next ? 'NEXT CHAPTER' : won ? 'PLAY AGAIN' : 'TRY AGAIN');
  overlayPrimary.dataset.action = paused ? 'resume' : next ? 'next_level' : 'restart';
  if (changed) overlayPrimary.focus();
}

stagePicker.addEventListener('click', () => {
  dialog.showModal();
  chapterButtons[game.state.level].focus();
});

chapterList.addEventListener('click', event => {
  const button = event.target.closest('[data-level]');
  if (button && sendAction({ type: 'select', level: Number(button.dataset.level) })) dialog.close();
});

sound.addEventListener('click', () => {
  const muted = audio.toggle();
  sound.setAttribute('aria-pressed', String(muted));
  sound.textContent = muted ? 'Unmute' : 'Mute';
});

arena.addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (button && button.getAttribute('aria-disabled') !== 'true') {
    audio.unlock();
    sendAction(button.dataset.action);
  }
});

document.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || dialog.open) return;
  const skill = Object.entries(SKILLS).find(([, value]) => value.key === event.key);
  const action = skill?.[0] ?? (event.key === 'Escape' ? ({ playing: 'pause', paused: 'resume' })[game.state.phase] : undefined);
  if (action) {
    event.preventDefault();
    audio.unlock();
    sendAction(action);
  }
});

let last;
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - (last ?? now)) / 1000));
  last = now;
  game.update(dt);
  const events = game.drainEvents();
  renderer.events(events);
  renderer.render(game.state, dt);
  events.forEach(audio.play);
  if (events.length || game.state.phase === 'playing') syncHud();
  requestAnimationFrame(frame);
}

syncHud();
renderer.render(game.state, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('hero-duel-rpg');
