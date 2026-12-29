import { bootstrapGameSdk } from './sdk.js';
import { clamp, LEVELS, MODES, VIEW } from "./config.js";
import { Game, runSelfTests } from "./game.js";
import { Renderer } from "./renderer.js";
import { BayAudio } from "./audio.js";

const game = new Game();
const byId = id => document.getElementById(id);
const shell = byId("game");
const canvas = byId("bay");
const stage = byId("stage");
const mode = byId("mode");
const renderer = new Renderer(canvas);
const audio = new BayAudio();
const held = new Map();
const bridgeHeld = new Set();
const pointer = { x: 0, y: 0 };
const movement = {
  KeyW: "up", ArrowUp: "up", KeyS: "down", ArrowDown: "down",
  KeyA: "left", ArrowLeft: "left", KeyD: "right", ArrowRight: "right", KeyR: "rewind",
};
const gameplay = { KeyF: "fly", KeyE: "ride", Tab: "shatter", Space: "jump" };
const aliases = { wings: "fly", toggle_wings: "fly", tram: "ride", interact: "ride", switch_world: "shatter" };
const directions = new Set(["up", "down", "left", "right", "rewind"]);
const controls = [...shell.querySelectorAll("button, select")];

const setText = (id, value) => {
  const element = byId(id);
  if (element.textContent !== String(value)) element.textContent = value;
};

function selectRoute() {
  const changed = game.select(Number(stage.value), mode.value);
  if (changed) {
    renderer.reset();
    setText("route-tip", game.level.tip);
  }
  return changed;
}

for (const [index, level] of LEVELS.entries()) {
  stage.add(new Option(`${String(index + 1).padStart(2, "0")} · ${level.name}`, index));
}
for (const [id, settings] of Object.entries(MODES)) mode.add(new Option(settings.label, id));
selectRoute();

function clearInput() {
  held.clear();
  bridgeHeld.clear();
}

function updatePhase(phase) {
  shell.dataset.phase = phase;
  const ready = phase === "ready";
  const playing = phase === "playing";
  const modal = !ready && !playing;
  byId("title-screen").hidden = !ready;
  byId("hud").hidden = ready;
  byId("pause").hidden = !playing;
  byId("flight-hint").hidden = !playing;
  byId("touch-controls").hidden = !playing;
  byId("dialog-shade").hidden = !modal;
  for (const control of controls) control.inert = modal && !control.closest(".dialog");
  if (modal) {
    clearInput();
    const final = game.levelIndex === LEVELS.length - 1;
    const heading = phase === "paused" ? "Flight paused" : phase === "win" ? final ? "Skywing mastered" : "Route cleared" : "Flight ended";
    const summary = phase === "paused" ? "Your place in the bay is held."
      : phase === "win" ? `${game.score.toLocaleString("en")} points · ${game.level.name}`
      : game.hearts === 0 ? "The tide caught you. Try landing on an island or the tram." : "Time ran out before you reached the far gate.";
    const next = phase === "paused" ? ["Resume", "resume"] : phase === "win" && !final ? ["Next stage", "next_level"] : phase === "win" ? ["Stage select", "title"] : ["Try again", "restart"];
    setText("dialog-label", phase === "paused" ? game.level.name : phase === "win" ? "The far torii is open" : game.level.name);
    setText("dialog-title", heading);
    setText("dialog-copy", summary);
    setText("dialog-main", next[0]);
    byId("dialog-main").dataset.action = next[1];
    const secondary = byId("dialog-main").nextElementSibling;
    secondary.querySelector('[data-action="restart"]').hidden = next[1] === "restart";
    secondary.querySelector('[data-action="title"]').hidden = next[1] === "title";
    byId("dialog-main").focus({ preventScroll: true });
  }
}

function dispatch(action) {
  const type = typeof action === "string" ? action : action?.type || action?.action;
  if (typeof type !== "string") return false;
  if (typeof action === "object" && directions.has(type) && typeof action.pressed === "boolean") {
    if (game.phase !== "playing" && action.pressed) return false;
    if (action.pressed) bridgeHeld.add(type);
    else bridgeHeld.delete(type);
    if (type === "up" && action.pressed) game.action("jump");
    return true;
  }
  if (type === "select_stage" && typeof action === "object" && game.phase === "title") {
    const index = Number(action.level) - 1;
    const selectedMode = action.mode ?? mode.value;
    if (!game.select(index, selectedMode)) return false;
    stage.value = String(index);
    mode.value = selectedMode;
    renderer.reset();
    setText("route-tip", game.level.tip);
    return true;
  }
  const resolved = Object.hasOwn(aliases, type) ? aliases[type] : type;
  if (!game.action(resolved)) return false;
  if (["start", "restart", "next_level", "title"].includes(resolved)) {
    clearInput();
    renderer.reset();
  }
  if (resolved === "title") {
    stage.value = String(game.levelIndex);
    setText("route-tip", game.level.tip);
  }
  const phase = game.getState().phase;
  if (shell.dataset.phase !== phase) {
    updatePhase(phase);
    if (phase === "ready") byId("play").focus({ preventScroll: true });
    if (phase === "playing") document.activeElement?.blur();
  }
  return true;
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction: dispatch,
  runSelfTests,
};

shell.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  audio.unlock();
  if (button.id === "mute") {
    const muted = audio.toggle();
    button.setAttribute("aria-pressed", String(muted));
    setText("mute", muted ? "Sound off" : "Sound on");
  } else if (button.dataset.action) dispatch(button.dataset.action);
});
stage.addEventListener("change", selectRoute);
mode.addEventListener("change", selectRoute);

window.addEventListener("keydown", event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === "Escape" && (game.phase === "playing" || game.phase === "paused")) {
    event.preventDefault();
    if (!event.repeat) dispatch(game.phase === "paused" ? "resume" : "pause");
    return;
  }
  if (game.phase !== "playing") return;
  const direction = movement[event.code];
  const action = gameplay[event.code];
  if (!direction && !action) return;
  if (event.code === "Space" && event.target instanceof HTMLButtonElement) return;
  event.preventDefault();
  if (event.repeat) return;
  audio.unlock();
  if (direction) {
    held.set(event.code, direction);
    if (direction === "up") dispatch("jump");
  } else dispatch(action);
});
window.addEventListener("keyup", event => held.delete(event.code));
window.addEventListener("blur", clearInput);
document.addEventListener("visibilitychange", () => {
  if (document.hidden && game.phase === "playing") dispatch("pause");
});

for (const button of shell.querySelectorAll("[data-hold]")) {
  button.addEventListener("pointerdown", event => {
    if (game.phase !== "playing") return;
    event.preventDefault();
    audio.unlock();
    button.setPointerCapture(event.pointerId);
    held.set(event.pointerId, button.dataset.hold);
    if (button.dataset.hold === "up") dispatch("jump");
  });
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
    button.addEventListener(name, event => held.delete(event.pointerId));
  }
}
shell.addEventListener("pointermove", event => {
  if (event.pointerType !== "mouse") return;
  const box = canvas.getBoundingClientRect();
  pointer.x = clamp((event.clientX - box.left) / box.width * 2 - 1, -1, 1);
  pointer.y = clamp((event.clientY - box.top) / box.height * 2 - 1, -1, 1);
});
shell.addEventListener("pointerleave", () => { pointer.x = 0; pointer.y = 0; });

function sizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  const density = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(VIEW.width, Math.round(rect.width * density));
  canvas.height = Math.max(VIEW.height, Math.round(rect.height * density));
}
new ResizeObserver(sizeCanvas).observe(canvas);
sizeCanvas();

function updateHud() {
  const stats = game.getStats();
  setText("stage-number", `Stage ${String(stats.level).padStart(2, "0")}`);
  setText("stage-title", game.level.name);
  setText("seals", `${stats.seals}/${game.level.seals.length}`);
  setText("rifts", `${stats.rifts}/${game.level.rifts.length}`);
  byId("rift-stat").hidden = !game.level.rifts.length;
  setText("score", stats.score.toLocaleString("en"));
  setText("time", Math.ceil(stats.time) + "s");
  setText("lives", `${stats.hearts} ${stats.hearts === 1 ? "life" : "lives"}`);
  byId("wing-meter").value = stats.energy;
  byId("rewind-meter").value = stats.rewind;
  const touch = matchMedia("(pointer: coarse)").matches;
  const hint = game.rewinding ? "Rewinding"
    : game.player.riding ? (touch ? "Tram restores wing energy · Tap Tram to hop off" : "Tram restores wing energy · E to hop off")
      : game.unlocked() ? "Far torii open · Fly through the gate"
        : game.canRide() ? (touch ? "Tap Tram to board" : "E to board the ocean tram")
          : game.echo ? "Echo world · Gusts reverse direction" : "";
  byId("flight-hint").hidden = game.phase !== "playing" || !hint;
  if (hint) setText("flight-hint", hint);
}

let last = 0;
let hudTime = 0;
function frame(now) {
  const dt = last ? clamp((now - last) / 1000, 0, 0.05) : 0;
  last = now;
  const input = {};
  for (const key of held.values()) input[key] = true;
  for (const key of bridgeHeld) input[key] = true;
  game.advance(dt, input);
  const events = game.events.splice(0);
  renderer.consume(events);
  for (const event of events) audio.play(event, game.combo);
  renderer.draw(game, dt, pointer);
  audio.air(renderer.time, game.player.wings, game.rewinding, game.phase === "playing");
  const phase = game.getState().phase;
  if (phase !== shell.dataset.phase) {
    updatePhase(phase);
    hudTime = 0;
  }
  hudTime -= dt;
  if (hudTime <= 0 && phase !== "ready") {
    updateHud();
    hudTime = 0.08;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('kazehane');
