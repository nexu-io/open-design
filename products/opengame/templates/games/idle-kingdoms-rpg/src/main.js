import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { BOSS_STYLES, CHAPTERS, GENERALS, RELICS, TUNING, formatNumber } from './config.js';
import { Campaign, armyPower, forgeCost, maxHealth, upgradeCost } from './game.js';
import { Renderer } from './renderer.js';
import { WarAudio } from './audio.js';

const game = new Campaign();
const audio = new WarAudio();
const byId = id => document.getElementById(id);
const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(node => [node.id, node]));
const text = (node, value) => {
  value = String(value);
  if (node.textContent !== value) node.textContent = value;
};
const chapterNumber = index => String(index + 1).padStart(2, '0');

let idleGold = 0;
let hasSave = false;
try {
  const loaded = game.restore(JSON.parse(sdkStorage.getItem(TUNING.storageSlot)));
  hasSave = Boolean(loaded);
  idleGold = loaded?.idleGold || 0;
  if (idleGold) save();
} catch {
  // The campaign remains playable when the host restricts local storage.
}

let selected = game.state.level;
let tab = 'company';
let renderer;

function save() {
  try {
    sdkStorage.setItem(TUNING.storageSlot, JSON.stringify(game.serialize()));
    hasSave = true;
  } catch {
    // Embedded previews can deny storage.
  }
}

function getState() {
  const { phase } = game.state;
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  const s = game.state;
  return {
    level: s.level + 1, score: s.score, tick: s.tick, gold: s.gold, iron: s.ore, kills: s.kills,
    patrols: s.patrols, power: armyPower(s), health: s.hp, enemyHealth: s.foeHp, rally: Math.floor(s.order),
    generals: s.ranks.filter(Boolean).length, forge: s.forge, combo: s.combo,
  };
}

function selectChapter(level) {
  if (game.state.phase !== 'ready' || !Number.isInteger(level) || !CHAPTERS[level - 1]) return false;
  selected = level - 1;
  ui['chapter-dialog'].close();
  return true;
}

function setPhase(from, to) {
  if (game.state.phase !== from) return false;
  game.state.phase = to;
  return true;
}

function showTitle() {
  const s = game.state;
  if (s.phase === 'ready') return false;
  selected = s.cleared && s.level === CHAPTERS.length - 1 ? 0 : s.level;
  if (s.boss && !s.cleared) {
    s.hp = maxHealth(s);
    game.spawn();
  }
  s.phase = 'ready';
  game.events.length = 0;
  return true;
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  if (!input || typeof input !== 'object') return false;
  const type = input.type ?? input.action;
  const s = game.state;
  let applied;
  switch (type) {
    case 'start': {
      const level = input.level === undefined ? selected : input.level - 1;
      if (!Number.isInteger(level) || !CHAPTERS[level]) return false;
      applied = game.start(level);
      break;
    }
    case 'restart': applied = game.restart(); break;
    case 'pause': applied = setPhase('playing', 'paused'); break;
    case 'resume': applied = setPhase('paused', 'playing'); break;
    case 'next_level': applied = game.next(); break;
    case 'title': applied = showTitle(); break;
    case 'select_stage': applied = selectChapter(input.level); break;
    case 'recruit': applied = game.train(input.index ?? s.ranks.indexOf(0), true); break;
    case 'upgrade': applied = s.ranks[input.index ?? 0] > 0 && game.train(input.index ?? 0); break;
    case 'train': applied = game.train(input.index); break;
    case 'equip': applied = game.equip(input.index); break;
    case 'forge': applied = game.forge(); break;
    case 'challenge':
    case 'challenge_boss': applied = game.challenge(); break;
    case 'rally':
    case 'tap': applied = game.rally(); break;
    default: return false;
  }
  if (!applied) return false;
  if (game.state.phase !== 'ready' && ui['chapter-dialog'].open) ui['chapter-dialog'].close();
  flushEvents();
  if (['start', 'restart', 'next_level', 'title', 'pause'].includes(type)) save();
  paintHud();
  if (type === 'start' && game.state.phase === 'playing') ui.battle.querySelector('[data-action="pause"]').focus({ preventScroll: true });
  return true;
}

function runSelfTests() {
  const checks = {
    chapterCatalog: ['Ten escalating chapters with distinct opponents.', () =>
      CHAPTERS.length === 10 && new Set(CHAPTERS.map(chapter => chapter.boss)).size === 10 &&
      CHAPTERS.every((chapter, i) => !i || chapter.hp > CHAPTERS[i - 1].hp)],
    liveTick: ['Ready and paused frames freeze the tick, and reading stats has no side effects.', test => {
      const before = getStats().tick;
      test.update(.05);
      test.start();
      test.update(.05);
      test.state.phase = 'paused';
      test.update(.05);
      return test.state.tick === 1 && getStats().tick === before;
    }],
    company: ['Recruitment, ranks, and spending update the strength of the company.', test => {
      test.start();
      const power = armyPower(test.state);
      return test.train(1, true) && !test.train(1, true) && test.train(0) &&
        armyPower(test.state) > power && test.state.gold === TUNING.startingGold - 86;
    }],
    patrolAndRally: ['Three patrols earn the boss challenge and a charge for Rally.', test => {
      test.start();
      test.train(1);
      if (test.challenge()) return false;
      for (let i = 0; i < 600 && test.state.patrols < TUNING.patrolSize; i++) test.update(.05);
      if (!test.challenge() || test.state.order < TUNING.orderMax) return false;
      const before = test.state.foeHp;
      return test.rally() && test.state.foeHp < before && test.state.order === 0;
    }],
    bossAndRelic: ['A boss drops a usable relic and opens the next chapter.', test => {
      test.start();
      test.train(1);
      for (let i = 0; i < 600 && test.state.patrols < TUNING.patrolSize; i++) test.update(.05);
      if (!test.challenge()) return false;
      test.rally();
      for (let i = 0; i < 800 && test.state.phase === 'playing'; i++) test.update(.05);
      return test.state.phase === 'win' && test.state.unlockedRelic === 0 && test.next() &&
        test.state.level === 1 && test.equip() && test.forge();
    }],
    recoverableDefeat: ['Boss defeat preserves the company and supplies for another attempt.', test => {
      test.start();
      test.state.patrols = TUNING.patrolSize;
      test.challenge();
      test.state.hp = 1;
      for (let i = 0; i < 80 && test.state.phase === 'playing'; i++) test.update(.05);
      const gold = test.state.gold;
      return test.state.phase === 'loss' && test.restart() && test.state.phase === 'playing' &&
        test.state.hp === maxHealth(test.state) && test.state.gold === gold && !test.state.boss;
    }],
    storage: ['Saved ranks reload and offline gold respects its time cap.', test => {
      test.start(4);
      test.train(0);
      const raw = JSON.parse(JSON.stringify(test.serialize(1000)));
      const restored = new Campaign();
      const bonus = restored.restore(raw, 1000 + 9e7);
      return bonus.idleGold === Math.floor(TUNING.maxOfflineSeconds / 12) * Math.ceil(CHAPTERS[4].pay / 3) &&
        restored.state.gold === raw.gold + bonus.idleGold && restored.state.ranks[0] === raw.ranks[0] &&
        restored.state.tick === 0 && restored.state.phase === 'ready';
    }],
  };

  return Object.fromEntries(Object.entries(checks).map(([name, [detail, test]]) => {
    try {
      return [name, { pass: Boolean(test(new Campaign())), detail }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}

window.__omGame = {
  getState, getStats, sendAction, runSelfTests,
  start: () => sendAction('start'),
  restart: () => sendAction('restart'),
};

renderer = new Renderer(ui.field);

for (const [i, chapter] of CHAPTERS.entries()) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'chapter-row';
  row.dataset.level = i + 1;
  row.innerHTML = '<span></span><strong></strong><small></small>';
  const [number, name, boss] = row.children;
  number.textContent = chapterNumber(i);
  name.textContent = chapter.name;
  boss.textContent = chapter.boss;
  ui['chapter-list'].append(row);
}

const generalCards = GENERALS.map((general, i) => {
  const card = document.createElement('article');
  card.className = 'general';
  card.style.setProperty('--armor', general.dark);
  card.style.setProperty('--crest', general.color);
  card.innerHTML = '<span class="general-mark" lang="zh" aria-hidden="true"></span><div><h3></h3><p></p></div><button type="button"></button>';
  const [mark, copy, button] = card.children;
  mark.textContent = general.mark;
  copy.firstElementChild.textContent = general.name;
  button.dataset.action = 'train';
  button.dataset.index = i;
  ui.company.append(card);
  return { rank: copy.lastElementChild, button };
});

const forgeRows = RELICS.map((relic, i) => {
  const row = document.createElement('div');
  row.className = 'armory-row';
  row.innerHTML = '<div><strong></strong><small></small></div><button class="forge-button" type="button"></button>';
  const [copy, button] = row.children;
  copy.firstElementChild.textContent = relic.name;
  copy.lastElementChild.textContent = '+' + relic.power + ' power';
  button.dataset.action = 'equip';
  button.dataset.index = i;
  ui.armory.append(row);
  return { row, button };
});
const forgeRow = document.createElement('div');
forgeRow.className = 'armory-row';
forgeRow.innerHTML = '<div><strong>Temper weapon</strong><small></small></div><button class="forge-button" type="button" data-action="forge"></button>';
ui.armory.append(forgeRow);
const forgeHint = document.createElement('p');
forgeHint.textContent = 'Defeat a chapter boss to claim your first relic.';
ui.armory.append(forgeHint);

let previousPhase;
function paintHud() {
  const s = game.state;
  const chapter = game.chapter;
  const ready = s.phase === 'ready';
  const playing = s.phase === 'playing';
  ui.title.hidden = !ready;
  ui.battle.hidden = ready;
  if (ready) {
    text(ui['chapter-index'], chapterNumber(selected));
    text(ui['chapter-name'], CHAPTERS[selected].name);
    const resume = hasSave && selected === s.level;
    text(ui['title-note'], resume && idleGold ? '+' + formatNumber(idleGold) + ' gold earned while away.' :
      resume ? 'Saved company available for this chapter.' :
      hasSave ? 'Starting here creates a new company.' : CHAPTERS[selected].story);
  } else {
    text(ui.province, 'CHAPTER ' + chapterNumber(s.level) + '  /  ' + chapter.province);
    text(ui.location, chapter.name);
    text(ui.gold, formatNumber(s.gold));
    text(ui.iron, formatNumber(s.ore));
    text(ui['health-count'], s.hp);
    text(ui['foe-name'], s.boss ? chapter.boss : chapter.foe);
    text(ui['foe-count'], s.foeHp);
    ui.health.style.width = 100 * s.hp / maxHealth(s) + '%';
    ui['foe-health'].style.width = 100 * s.foeHp / s.foeMax + '%';
    ui.rally.disabled = !playing || s.recovering || s.order < TUNING.orderMax;
    ui['rally-fill'].style.width = s.order + '%';
    text(ui['rally-label'], s.order >= TUNING.orderMax ? 'Full charge' : Math.floor(s.order) + '% charge');
    ui.challenge.disabled = !playing || s.boss || s.patrols < TUNING.patrolSize;
    text(ui['challenge-label'], s.patrols >= TUNING.patrolSize ? chapter.boss :
      s.patrols + ' / ' + TUNING.patrolSize + ' patrols');
    text(ui['battle-status'].lastChild, s.boss ? ' ' + BOSS_STYLES[chapter.style].label.toUpperCase() : ' AUTO BATTLE');
    text(ui.power, formatNumber(armyPower(s)) + ' POWER');

    if (tab === 'company') {
      generalCards.forEach(({ rank, button }, i) => {
        const cost = upgradeCost(s, i);
        text(rank, s.ranks[i] ? GENERALS[i].role + ' · Lv ' + s.ranks[i] : GENERALS[i].role);
        text(button, (s.ranks[i] ? 'Upgrade' : 'Recruit') + ' · ' + formatNumber(cost) + ' gold');
        button.disabled = !playing || s.gold < cost;
      });
    } else {
      forgeRows.forEach(({ row, button }, i) => {
        row.hidden = i > s.unlockedRelic;
        text(button, i === s.equipped ? 'Equipped' : 'Equip');
        button.disabled = !playing || i === s.equipped;
      });
      forgeHint.hidden = s.unlockedRelic >= 0;
      forgeRow.hidden = s.equipped < 0;
      text(forgeRow.querySelector('small'), 'Forge rank ' + s.forge + ' · +9 power per rank');
      const button = forgeRow.lastElementChild;
      text(button, forgeCost(s) + ' iron');
      button.disabled = !playing || s.ore < forgeCost(s);
    }
  }

  if (previousPhase !== s.phase) {
    previousPhase = s.phase;
    paintOutcome(s, chapter);
  }
}

function paintOutcome(s, chapter) {
  if (s.phase !== 'paused' && s.phase !== 'loss' && s.phase !== 'win') {
    ui.outcome.close();
    return;
  }
  const final = s.level === CHAPTERS.length - 1;
  const views = {
    paused: ['WAR CAMP', 'Campaign paused', 'Resume the field battle when your company is ready.', 'Resume', 'resume'],
    loss: ['COMPANY RETREATS', 'The lines broke', 'Your generals and supplies are intact. Regroup and train before facing ' + chapter.boss + ' again.', 'Regroup', 'restart'],
    win: ['VICTORY', final ? 'The realm is yours' : chapter.name + ' secured',
      chapter.boss + ' fell. Loot recovered: ' + RELICS[Math.floor(s.level / 2)].name + '.',
      final ? 'Chapter select' : 'Next chapter', final ? 'title' : 'next_level'],
  };
  const [kicker, title, note, button, action] = views[s.phase];
  text(ui['outcome-kicker'], kicker);
  text(ui['outcome-title'], title);
  text(ui['outcome-note'], note);
  text(ui['outcome-primary'], button);
  ui['outcome-primary'].dataset.action = action;
  ui['outcome-secondary'].hidden = s.phase === 'win' && final;
  if (!ui.outcome.open) ui.outcome.showModal();
}

function flushEvents() {
  if (!game.events.length) return;
  for (const event of game.events.splice(0)) {
    renderer?.event(event, game.state);
    audio.play(event);
    if (['loot', 'train', 'forge', 'win', 'loss'].includes(event.type)) save();
  }
}

ui.stages.addEventListener('click', () => {
  for (const row of ui['chapter-list'].children) row.setAttribute('aria-current', String(Number(row.dataset.level) === selected + 1));
  ui['chapter-dialog'].showModal();
  ui['chapter-list'].children[selected].focus({ preventScroll: true });
});
ui.outcome.addEventListener('cancel', event => {
  event.preventDefault();
  if (game.state.phase === 'paused') sendAction('resume');
});

document.querySelector('.shell').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const { action, index, level, close, tab: nextTab } = button.dataset;
  if (button === ui.sound) {
    audio.muted = !audio.muted;
    audio.unlock();
    ui.sound.setAttribute('aria-pressed', String(!audio.muted));
    ui.sound.setAttribute('aria-label', audio.muted ? 'Sound off' : 'Sound on');
    ui.sound.title = audio.muted ? 'Sound off' : 'Sound on';
  } else if (action) {
    audio.unlock();
    sendAction({ type: action, index: index === undefined ? undefined : Number(index) });
  } else if (close) {
    byId(close).close();
  } else if (level) {
    sendAction({ type: 'select_stage', level: Number(level) });
  } else if (nextTab) {
    tab = nextTab;
    ui.company.hidden = tab !== 'company';
    ui.armory.hidden = tab !== 'armory';
    document.querySelectorAll('[data-tab]').forEach(toggle => toggle.setAttribute('aria-pressed', String(toggle === button)));
    paintHud();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state.phase === 'playing') save();
});

let previousTime;
let hudClock = 0;
paintHud();
renderer.draw(0, game.state, selected);
requestAnimationFrame(function frame(now) {
  const dt = Math.max(0, Math.min(TUNING.maxFrame, (now - (previousTime ?? now)) / 1000));
  previousTime = now;
  game.update(dt);
  flushEvents();
  renderer.draw(dt, game.state, selected);
  hudClock += dt;
  if (hudClock >= .08 || previousPhase !== game.state.phase) {
    hudClock = 0;
    paintHud();
  }
  requestAnimationFrame(frame);
});
bootstrapGameSdk('idle-kingdoms-rpg');
