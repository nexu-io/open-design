import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, RENOVATIONS, RULES, STORAGE_SLOT, TILES } from "./config.js";
import { GardenGame, cleanGarden, runSelfTests } from "./game.js";
import { Renderer } from "./renderer.js";
import { GardenAudio } from "./audio.js";

const byId = id => document.getElementById(id);
const canvas = byId("estate");
const game = new GardenGame();
const audio = new GardenAudio();
const screens = {
  title: byId("titleScreen"), board: byId("hud"), garden: byId("gardenScreen"),
  dialog: byId("dialogScreen"),
};
const stageSelect = byId("stageSelect");
const dialogScreen = screens.dialog;
const dialogPrimary = byId("dialogPrimary");
const dialogLinks = byId("dialogLinks");
const phaseMap = { title: "ready", playing: "playing", paused: "paused", victory: "win", gameover: "loss" };
const format = new Intl.NumberFormat("en");
let garden = loadGarden();
let screen = "title";
let gardenOrigin = "title";
let focusId = null;
let earned = 0;
let renderer;

window.__omGame = {
  getState() {
    const phase = phaseMap[game.phase];
    return {
      selfId: "player-1",
      players: { "player-1": { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === "win" || phase === "loss" ? phase : null,
    };
  },
  getStats() {
    return {
      tick: game.tick, score: game.score, level: game.level + 1, stars: game.stars,
      gardenStars: garden.stars, renovated: garden.restored.filter(Boolean).length,
      tilesLeft: game.tiles.length - game.tiles.filter(tile => tile.gone).length,
      tray: game.tray.length, combo: game.combo, undos: game.undos, hints: game.hints,
    };
  },
  sendAction,
  runSelfTests,
};

function loadGarden() {
  try {
    return cleanGarden(JSON.parse(sdkStorage.getItem(STORAGE_SLOT)));
  } catch {
    return cleanGarden();
  }
}

function saveGarden() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(garden));
  } catch {
    // Embedded players may disable storage. Progress still works in the active game.
  }
}

function announce(message) {
  byId("announcement").textContent = message;
}

function accessibleTile(tile) {
  return TILES[tile.kind].name;
}

function updateHUD() {
  byId("score").textContent = format.format(game.score);
  byId("roundStars").textContent = game.stars;
  byId("undoCount").textContent = game.undos;
  byId("hintCount").textContent = game.hints;
  screens.board.querySelector('[data-action="undo"]').disabled = !game.undos || !game.history.length;
  screens.board.querySelector('[data-action="hint"]').disabled = !game.hints;
}

function button(label, action) {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  element.dataset.action = action;
  return element;
}

function setDialog(label, title, message, primary, links = []) {
  byId("dialogLabel").textContent = label;
  byId("dialogTitle").textContent = title;
  byId("dialogText").textContent = message;
  dialogPrimary.textContent = primary[0];
  dialogPrimary.dataset.action = primary[1];
  dialogLinks.replaceChildren(...links.map(([text, action]) => button(text, action)));
}

function refreshGarden() {
  byId("gardenStars").textContent = garden.stars;
  const list = RENOVATIONS.map((item, index) => {
    const row = document.createElement("article");
    row.className = "renovation";
    const copy = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = item.name;
    const description = document.createElement("p");
    description.textContent = item.description;
    copy.append(title, description);
    const purchased = garden.restored[index];
    const buy = button(purchased ? "Restored" : String(item.cost), "renovate");
    if (!purchased) {
      const icon = document.createElement("i");
      icon.className = "star";
      icon.setAttribute("aria-hidden", "true");
      buy.prepend(icon);
    }
    buy.dataset.index = index;
    buy.setAttribute("aria-label", purchased ? `${item.name} restored` : `Restore ${item.name} for ${item.cost} stars`);
    buy.disabled = purchased || garden.stars < item.cost;
    row.append(copy, buy);
    return row;
  });
  byId("renovations").replaceChildren(...list);
}

function show(next) {
  screen = next;
  const isDialog = ["paused", "win", "loss"].includes(next);
  for (const [name, element] of Object.entries(screens)) {
    element.hidden = name === "dialog" ? !isDialog : name !== next;
  }
  canvas.tabIndex = next === "board" ? 0 : -1;
  if (next === "title") {
    byId("titleStars").textContent = garden.stars;
    screens.title.querySelector(".play").focus({ preventScroll: true });
  }
  if (next === "board") {
    updateHUD();
    canvas.focus({ preventScroll: true });
  }
  if (next === "garden") {
    refreshGarden();
    screens.garden.querySelector(".back").focus({ preventScroll: true });
  }
  if (isDialog) dialogPrimary.focus({ preventScroll: true });
}

function begin(level) {
  if (!Number.isInteger(level) || !LEVELS[level]) return false;
  game.reset(level);
  stageSelect.value = level;
  byId("stageBadge").textContent = `Stage ${String(level + 1).padStart(2, "0")} / ${LEVELS.length}`;
  byId("stageName").textContent = LEVELS[level].name;
  focusId = null;
  earned = 0;
  renderer.clearEffects();
  show("board");
  announce(`${LEVELS[level].name}. Tap uncovered tiles to match three.`);
  return true;
}

function result() {
  if (game.phase === "victory") {
    earned = Math.max(0, game.stars - garden.cleared[game.level]);
    garden.cleared[game.level] += earned;
    garden = cleanGarden(garden);
    saveGarden();
    audio.play("win");
    renderer.celebrate();
    const lastStage = game.level === LEVELS.length - 1;
    const reward = earned === 1 ? "1 star added to your garden" : `${earned} stars added to your garden`;
    setDialog("Stage cleared", lastStage ? "Arbor in Bloom" : "Lovely work!", `${format.format(game.score)} points · ${reward}.`,
      lastStage ? ["Renovate garden", "garden"] : ["Next stage", "next_level"],
      lastStage ? [["Stage select", "title"]] : [["Renovate garden", "garden"], ["Stage select", "title"]]);
    show("win");
  } else if (game.phase === "gameover") {
    audio.play("loss");
    const canUndo = game.undos > 0 && game.history.length > 0;
    setDialog("Tray full", "Room to grow",
      canUndo ? "Undo the last pick to make room, or try the stage again." : "Try the stage again and group tiles in threes.",
      canUndo ? ["Undo last pick", "undo"] : ["Try again", "restart"],
      canUndo ? [["Restart", "restart"], ["Stage select", "title"]] : [["Stage select", "title"]]);
    show("loss");
  }
}

function pick(tile) {
  if (game.phase !== "playing" || !tile) return false;
  const pickup = game.pick(tile.id);
  if (!pickup) {
    audio.play("deny");
    renderer.reject(tile);
    announce("This tile is covered. Clear the tiles above it first.");
    return false;
  }
  focusId = null;
  renderer.picked(pickup, game.combo);
  audio.play(pickup.match.length ? "match" : "pick", pickup.match.length ? game.combo : tile.kind);
  announce(pickup.match.length ? `Matched three. ${game.stars} stars this stage.` :
    `${accessibleTile(tile)} added. ${game.tray.length} of ${RULES.traySize} tray slots full.`);
  updateHUD();
  if (game.phase !== "playing") result();
  return true;
}

function sendAction(action) {
  const payload = typeof action === "string" ? { type: action } : action;
  if (!payload || typeof payload !== "object") return false;
  switch (payload.type ?? payload.action) {
    case "start":
      return begin(typeof payload.level === "number" ? payload.level - 1 : Number(stageSelect.value));
    case "restart":
      return begin(game.level);
    case "pause":
      if (game.phase !== "playing") return false;
      game.phase = "paused";
      setDialog("Stage paused", "Take a breather", "Your tiles are right where you left them.",
        ["Resume", "resume"], [["Restart", "restart"], ["Stage select", "title"]]);
      show("paused");
      return true;
    case "resume":
      if (game.phase !== "paused") return false;
      game.phase = "playing";
      show("board");
      return true;
    case "next_level":
      return game.phase === "victory" && begin(game.level + 1);
    case "pick":
    case "tap": {
      const id = payload.tileId ?? payload.id;
      if (Number.isInteger(id)) return pick(game.tiles[id]);
      return Number.isFinite(payload.x) && Number.isFinite(payload.y) &&
        pick(renderer.hit(game.tiles, payload));
    }
    case "undo": {
      const tile = game.undo();
      if (!tile) return false;
      renderer.clearEffects();
      renderer.focusHint(tile);
      audio.play("hint");
      announce(`${accessibleTile(tile)} returned to the stack.`);
      if (screen === "loss") show("board");
      updateHUD();
      return true;
    }
    case "hint": {
      const tile = game.hint();
      if (!tile) return false;
      renderer.focusHint(tile);
      audio.play("hint");
      announce(`Try the uncovered ${accessibleTile(tile)}.`);
      updateHUD();
      return true;
    }
    case "title":
      game.reset(game.level, "title");
      renderer.clearEffects();
      show("title");
      return true;
    case "garden":
      if (!["title", "win"].includes(screen)) return false;
      gardenOrigin = screen;
      show("garden");
      return true;
    case "back":
      if (screen !== "garden") return false;
      show(gardenOrigin);
      return true;
    case "renovate": {
      const index = Number(payload.index);
      const item = RENOVATIONS[index];
      if (screen !== "garden" || !item || garden.restored[index] || garden.stars < item.cost) return false;
      garden.restored[index] = true;
      garden = cleanGarden(garden);
      saveGarden();
      audio.play("win");
      renderer.celebrate();
      refreshGarden();
      screens.garden.querySelector(".back").focus({ preventScroll: true });
      announce(`${item.name} restored. ${garden.stars} stars available.`);
      return true;
    }
    default:
      return false;
  }
}

for (const [index, level] of LEVELS.entries()) {
  const option = document.createElement("option");
  option.value = index;
  option.textContent = `${String(index + 1).padStart(2, "0")} · ${level.name}`;
  stageSelect.append(option);
}
document.querySelector(".game").addEventListener("click", event => {
  const target = event.target.closest("button[data-action]");
  if (!target || target.disabled) return;
  audio.wake();
  sendAction({ type: target.dataset.action, index: target.dataset.index });
});
canvas.addEventListener("pointerdown", event => {
  if (screen !== "board" || !event.isPrimary || event.button !== 0) return;
  event.preventDefault();
  audio.wake();
  const point = renderer.point(event.clientX, event.clientY);
  sendAction({ type: "tap", ...point });
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    const action = { board: "pause", paused: "resume", garden: "back" }[screen];
    if (action) {
      event.preventDefault();
      sendAction(action);
    }
    return;
  }
  if (screen !== "board" || document.activeElement !== canvas) return;
  if (["Enter", " "].includes(event.key)) {
    event.preventDefault();
    audio.wake();
    pick(game.tiles[focusId]);
  }
  if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
    event.preventDefault();
    const choices = game.tiles.filter(tile => game.isOpen(tile))
      .sort((a, b) => a.y - b.y || a.x - b.x);
    const current = choices.findIndex(tile => tile.id === focusId);
    const back = event.key === "ArrowLeft" || event.key === "ArrowUp";
    const index = current < 0 ? (back ? choices.length - 1 : 0) :
      (current + (back ? -1 : 1) + choices.length) % choices.length;
    if (choices[index]) {
      focusId = choices[index].id;
      announce(accessibleTile(choices[index]));
    }
  }
});
dialogScreen.setAttribute("role", "dialog");
dialogScreen.setAttribute("aria-modal", "true");

renderer = new Renderer(canvas);
canvas.tabIndex = -1;
byId("titleStars").textContent = garden.stars;
let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.max(0, Math.min((now - previous) / 1000, .05));
  previous = now;
  game.update(dt);
  renderer.advance(dt);
  renderer.paint(game, garden, screen, focusId);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('garden-makeover-match');
