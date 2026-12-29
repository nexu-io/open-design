import { bootstrapGameSdk } from './sdk.js';
import { DIRECTIONS, LEVELS, RULES } from "./config.js";
import { Game, runSelfTests } from "./game.js";
import { PuzzleAudio } from "./audio.js";
import { Renderer } from "./renderer.js";

const byId = (id) => document.getElementById(id);
const shell = byId("shell");
const canvas = byId("scene");
const boardSlot = byId("board-slot");
const stageSelect = byId("stage-select");
const progress = byId("progress");
const outcome = byId("outcome");
const outcomePrimary = byId("outcome-primary");
const audioToggle = byId("audio-toggle");
const modes = [...shell.querySelectorAll("[data-mode]")];
const gameButtons = [...shell.querySelectorAll(".game-actions button[data-action]")];
const clearPathTip = "Tap an arrow with a clear path to the edge.";
const game = new Game();
const audio = new PuzzleAudio();
let renderer;
let keyboardPiece = null;
let victoryDelay = 0;
let previousTime;
let lastPhase;

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

renderer = new Renderer(canvas, boardSlot);
const observer = new ResizeObserver(() => renderer.resize());
observer.observe(canvas);
observer.observe(boardSlot);
window.addEventListener("resize", () => renderer.resize());
document.addEventListener("visibilitychange", () => {
  previousTime = undefined;
});

stageSelect.replaceChildren(...LEVELS.map(({ name }, index) => new Option(
  `${stageLabel(index)} · ${name}`,
  String(index),
)));

function stageLabel(index) {
  return String(index + 1).padStart(2, "0");
}

function updateSetup() {
  stageSelect.value = game.level;
  for (const button of modes) button.setAttribute("aria-pressed", button.dataset.mode === game.mode);
  byId("mode-detail").textContent = game.mode === "focus"
    ? "Three blocked taps end the run." : "No timer. No move limit.";
}

function updateHud() {
  const { phase } = game;
  const title = phase === "title";
  shell.dataset.phase = phase;
  byId("intro").hidden = !title;
  byId("setup").hidden = !title;
  byId("hud").hidden = title;
  byId("game-footer").hidden = title;
  boardSlot.tabIndex = phase === "playing" ? 0 : -1;

  if (title) {
    updateSetup();
  } else {
    byId("stage-number").textContent = `STAGE ${stageLabel(game.level)} / ${LEVELS.length}`;
    byId("stage-name").textContent = LEVELS[game.level].name;
    byId("score").textContent = game.score.toLocaleString();
    byId("remaining").textContent = `${game.board.pieces.size} left`;
    progress.max = game.total;
    progress.value = game.moves;
    for (const button of gameButtons) button.disabled = phase !== "playing";
    if (game.mode === "focus") {
      byId("tip").textContent = `Focus mode · ${game.lives} ${game.lives === 1 ? "chance" : "chances"} left`;
    }
  }

  const showOutcome = phase === "paused" || phase === "gameover" || (phase === "victory" && victoryDelay <= 0);
  if (showOutcome) updateOutcome();
  const shouldFocus = showOutcome && outcome.hidden;
  outcome.hidden = !showOutcome;
  if (shouldFocus) outcomePrimary.focus();
  if (lastPhase !== phase) {
    if (phase === "playing") boardSlot.focus({ preventScroll: true });
    if (title && lastPhase) shell.querySelector(".play").focus({ preventScroll: true });
    lastPhase = phase;
  }
  renderer.updateSlot();
}

function updateOutcome() {
  const { phase } = game;
  const finalStage = game.level === LEVELS.length - 1;
  let title;
  let detail;
  let primary;

  if (phase === "paused") {
    title = "Take a breath";
    detail = "Your board will be here when you’re ready.";
    primary = ["resume", "Resume"];
  } else if (phase === "gameover") {
    title = "Out of chances";
    detail = `${game.moves} of ${game.total} tiles cleared`;
    primary = ["restart", "Try again"];
  } else {
    title = finalStage ? "Final stage cleared" : "Board cleared";
    detail = `${game.score.toLocaleString()} points · ${game.moves} tiles cleared`;
    primary = finalStage ? ["title", "Choose a stage"] : ["next_level", "Next stage"];
  }
  byId("outcome-kicker").textContent = phase === "paused" ? "PAUSED" : `STAGE ${stageLabel(game.level)}`;
  byId("outcome-title").textContent = title;
  byId("outcome-detail").textContent = detail;
  outcomePrimary.dataset.action = primary[0];
  outcomePrimary.textContent = primary[1];
  byId("outcome-retry").hidden = primary[0] === "restart";
  outcome.querySelector('.outcome-actions [data-action="title"]').hidden = primary[0] === "title";
}

function setMessage(message, tip = message) {
  if (game.mode === "relax") byId("tip").textContent = tip;
  byId("announcement").textContent = message;
}

function sendAction(action, payload = {}) {
  const data = action && typeof action === "object" ? action : (payload ?? {});
  const type = typeof action === "string" ? action : (data.type ?? data.action);
  const event = game.action(type, data);
  if (!event) return false;
  audio.unlock();

  if (["start", "restart", "next_level", "title"].includes(type)) {
    renderer.reset();
    keyboardPiece = null;
    victoryDelay = 0;
    setMessage(clearPathTip);
  }
  if (event.type === "blocked") {
    setMessage("That arrow is blocked. Clear the tile in its path first.");
  } else if (event.type === "clear") {
    if (keyboardPiece === event.piece) keyboardPiece = nearestPiece(event.piece);
    setMessage(`${event.points} points. ${game.board.pieces.size} tiles left.`, clearPathTip);
  } else if (event.type === "hint") {
    const { x, y, arrow } = event.piece;
    setMessage(`Try row ${y + 1}, column ${x + 1}, pointing ${DIRECTIONS[arrow].label}.`);
    if (keyboardPiece) keyboardPiece = event.piece;
  }

  const victory = game.phase === "victory";
  if (victory && event.type === "clear") victoryDelay = renderer.reduced.matches ? 0 : 0.48;
  renderer.react(event, game.board, victory);
  audio.play(event, event.piece ? DIRECTIONS[event.piece.arrow].color : 0, victory);
  updateHud();
  return true;
}

function nearestPiece(origin, dx = 0, dy = 0) {
  let nearest = null;
  let lowest = Infinity;
  for (const piece of game.board.pieces.values()) {
    if (!origin) return piece;
    const x = piece.x - origin.x;
    const y = piece.y - origin.y;
    const forward = x * dx + y * dy;
    if ((dx || dy) && forward <= 0) continue;
    const distance = dx || dy ? forward + Math.abs(x * dy - y * dx) * 2 : Math.abs(x) + Math.abs(y);
    if (distance < lowest) {
      nearest = piece;
      lowest = distance;
    }
  }
  return nearest;
}

shell.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.mode) {
    game.select(game.level, button.dataset.mode);
    updateSetup();
  }
  if (button.dataset.action) sendAction(button.dataset.action);
  if (button === audioToggle) {
    audio.toggle();
    audioToggle.textContent = audio.muted ? "Sound off" : "Sound on";
    audioToggle.setAttribute("aria-pressed", !audio.muted);
  }
});

stageSelect.addEventListener("change", () => game.select(Number(stageSelect.value), game.mode));

canvas.addEventListener("pointerdown", (event) => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== "playing") return;
  keyboardPiece = null;
  const { x, y } = renderer.cellAt(event.clientX, event.clientY, game.board);
  sendAction("tap", { x, y });
});

canvas.addEventListener("pointermove", (event) => {
  if (event.pointerType !== "mouse" || game.phase !== "playing") return;
  const { x, y } = renderer.cellAt(event.clientX, event.clientY, game.board);
  renderer.hover = game.pieceAt(x, y);
  canvas.style.cursor = renderer.hover ? "pointer" : "";
});

canvas.addEventListener("pointerleave", () => {
  renderer.hover = null;
  canvas.style.cursor = "";
});

boardSlot.addEventListener("keydown", (event) => {
  if (game.phase !== "playing" || event.target !== boardSlot) return;
  const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (direction) {
    event.preventDefault();
    keyboardPiece = nearestPiece(keyboardPiece, ...direction) ?? keyboardPiece;
    if (keyboardPiece) {
      const { x, y, arrow } = keyboardPiece;
      byId("announcement").textContent = `Row ${y + 1}, column ${x + 1}, pointing ${DIRECTIONS[arrow].label}.`;
    }
  } else if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    keyboardPiece ??= nearestPiece(null);
    if (keyboardPiece) sendAction("tap", keyboardPiece);
  }
});

boardSlot.addEventListener("focus", () => {
  if (boardSlot.matches(":focus-visible")) keyboardPiece ??= nearestPiece(null);
});

boardSlot.addEventListener("blur", () => {
  keyboardPiece = null;
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (game.phase === "playing") sendAction("pause");
  else if (game.phase === "paused") sendAction("resume");
});

function frame(time) {
  const dt = previousTime === undefined ? 0 : Math.min(Math.max((time - previousTime) / 1000, 0), RULES.maxDelta);
  previousTime = time;
  game.step(dt);
  renderer.step(dt, game.phase === "paused");
  if (victoryDelay > 0) {
    victoryDelay -= dt;
    if (victoryDelay <= 0) updateHud();
  }
  renderer.draw(game, keyboardPiece);
  requestAnimationFrame(frame);
}

updateHud();
requestAnimationFrame(frame);
bootstrapGameSdk('chill-puzzle-300');
