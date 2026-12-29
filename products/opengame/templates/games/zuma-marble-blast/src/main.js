import { bootstrapGameSdk } from './sdk.js';
import { BOARD, LEVELS } from "./config.js";
import { Game, runSelfTests } from "./game.js";
import { Renderer } from "./renderer.js";
import { TempleAudio } from "./audio.js";

const byId = (id) => document.getElementById(id);
const canvas = byId("board");
const picker = byId("level");
const titleScreen = byId("title-screen");
const statusScreen = byId("status-screen");
const statusButton = byId("continue");
const soundButton = byId("sound");
const scoreLabel = byId("score");
const pressure = byId("pressure");
const game = new Game();
const audio = new TempleAudio();
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const renderer = new Renderer(canvas, reducedMotion.matches);
const held = new Set();
let pointer = null;
let previousTime = null;
let displayedScore = null;

for (const [index, level] of LEVELS.entries()) {
  picker.add(new Option(`${String(index + 1).padStart(2, "0")}   ${level.name}`, String(index + 1)));
}

const results = {
  paused: { kicker: "STAGE PAUSED", title: "Take a breath", copy: "Your marbles will wait.", button: "Resume" },
  win: { kicker: "RELIC SECURED", title: "Stage clear", button: "Next stage" },
  loss: { kicker: "THE SKULL AWAKENS", title: "Chain lost", button: "Retry stage" },
};

function updateHud() {
  const stats = game.stats();
  if (displayedScore !== stats.score) {
    displayedScore = stats.score;
    scoreLabel.textContent = stats.score.toLocaleString("en");
  }
  pressure.value = stats.distance / game.track.length;
}

function syncScreen(moveFocus = false) {
  const ready = game.phase === "ready";
  const playing = game.phase === "playing";
  const status = results[game.phase];
  titleScreen.hidden = !ready;
  statusScreen.hidden = !status;
  byId("hud").hidden = ready;
  byId("game-tools").hidden = !playing;
  byId("stage-number").textContent = `STAGE ${String(game.index + 1).padStart(2, "0")}`;
  byId("stage-name").textContent = game.level.name;
  picker.value = String(game.index + 1);
  updateHud();

  if (status) {
    const final = game.phase === "win" && game.index === LEVELS.length - 1;
    byId("status-kicker").textContent = final ? "FINAL RELIC SECURED" : status.kicker;
    byId("status-title").textContent = status.title;
    byId("status-copy").textContent = status.copy ?? `${game.score.toLocaleString("en")} points`;
    statusButton.textContent = final ? "Replay stage" : status.button;
  }

  if (moveFocus) {
    const target = ready ? byId("play") : playing ? canvas : statusButton;
    target.focus({ preventScroll: true });
  }
}

function dispatch(action, moveFocus = false) {
  const type = typeof action === "string" ? action : action?.type;
  if (!game.action(action)) return false;
  switch (type) {
    case "menu":
    case "start":
    case "restart":
    case "next_level":
      renderer.reset();
      // Stage changes also clear any aim or key gesture in progress.
      pointer = null;
      held.clear();
      syncScreen(moveFocus);
      break;
    case "pause":
    case "resume":
      pointer = null;
      held.clear();
      syncScreen(moveFocus);
      break;
  }
  return true;
}

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction: dispatch,
  runSelfTests,
};

function aimAt(event, type = "aim") {
  const rect = canvas.getBoundingClientRect();
  dispatch({
    type,
    x: (event.clientX - rect.left) * BOARD.width / rect.width,
    y: (event.clientY - rect.top) * BOARD.height / rect.height,
  });
}

canvas.tabIndex = 0;
canvas.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || pointer !== null || game.phase !== "playing") return;
  audio.unlock();
  canvas.focus({ preventScroll: true });
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  aimAt(event);
});
canvas.addEventListener("pointermove", (event) => {
  if (event.pointerId === pointer || (event.pointerType === "mouse" && pointer === null)) aimAt(event);
});
canvas.addEventListener("pointerup", (event) => {
  if (event.pointerId !== pointer) return;
  pointer = null;
  aimAt(event, "fire");
});
canvas.addEventListener("lostpointercapture", (event) => {
  if (event.pointerId === pointer) pointer = null;
});

picker.addEventListener("change", () => {
  game.load(Number(picker.value) - 1);
  renderer.reset();
});
byId("play").addEventListener("click", () => {
  audio.unlock();
  dispatch({ type: "start", level: Number(picker.value) }, true);
});
byId("pause").addEventListener("click", () => dispatch("pause", true));
byId("shuffle").addEventListener("click", () => {
  audio.unlock();
  dispatch("swap");
});
soundButton.addEventListener("click", () => {
  const enabled = audio.toggle();
  soundButton.setAttribute("aria-pressed", String(enabled));
  soundButton.textContent = enabled ? "Sound" : "Muted";
});
statusButton.addEventListener("click", () => {
  audio.unlock();
  if (game.phase === "paused") dispatch("resume", true);
  else if (game.phase === "loss" || game.index === LEVELS.length - 1) dispatch("restart", true);
  else dispatch("next_level", true);
});
byId("menu").addEventListener("click", () => dispatch("menu", true));

const rotationCodes = ["ArrowLeft", "ArrowRight"];
window.addEventListener("keydown", (event) => {
  if (event.code === "Escape") {
    if (!event.repeat && dispatch(game.phase === "paused" ? "resume" : "pause", true)) event.preventDefault();
    return;
  }
  if (game.phase !== "playing" || event.target instanceof HTMLButtonElement || event.target === picker) return;
  if (rotationCodes.includes(event.code)) {
    event.preventDefault();
    held.add(event.code);
  } else if (event.code === "Space" || event.code === "KeyX") {
    event.preventDefault();
    if (event.repeat) return;
    audio.unlock();
    dispatch(event.code === "Space" ? "fire" : "swap");
  }
});
window.addEventListener("keyup", (event) => held.delete(event.code));
window.addEventListener("blur", () => {
  pointer = null;
  held.clear();
});
document.addEventListener("visibilitychange", () => {
  previousTime = null;
  if (document.hidden) dispatch("pause");
});
reducedMotion.addEventListener("change", () => { renderer.reduceMotion = reducedMotion.matches; });

function frame(time) {
  const dt = previousTime === null ? 0 : Math.min(0.033, Math.max(0, (time - previousTime) / 1000));
  previousTime = time;
  const phase = game.phase;
  if (phase === "playing") {
    const direction = Number(held.has("ArrowRight")) - Number(held.has("ArrowLeft"));
    if (direction) dispatch({ type: "rotate", amount: direction * 3 * dt });
    game.update(dt);
    updateHud();
  }
  for (const event of game.events.splice(0)) {
    renderer.event(event);
    audio.play(event);
  }
  renderer.draw(game, time / 1000, dt);
  if (phase !== game.phase) syncScreen(true);
  requestAnimationFrame(frame);
}

syncScreen();
requestAnimationFrame(frame);
bootstrapGameSdk('zuma-marble-blast');
