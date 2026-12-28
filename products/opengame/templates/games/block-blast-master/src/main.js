import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { ENDLESS, RULES, SIZE, STAGES } from "./config.js";
import { Puzzle, runSelfTests } from "./game.js";
import { Renderer } from "./renderer.js";
import { BlockAudio } from "./audio.js";

const get = id => document.getElementById(id);
const canvas = get("scene");
const overlay = get("overlay");
const mode = get("mode");
const primary = get("primary");
const playUi = get("play-ui");
const audio = new BlockAudio();
const game = new Puzzle();
const renderer = new Renderer(canvas);
const player = "player-1";
const storageSlot = "block-blast-master-v2";
const format = new Intl.NumberFormat();
const stageTitle = (level, stage) => level < 0 ? stage.name : `${level + 1}. ${stage.name}`;
const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
let selected = 0;
let aim = null;
let revealTimer = 0;
let previousFrame = null;
let best = 0;

try {
  const saved = JSON.parse(sdkStorage.getItem(storageSlot));
  best = Number.isSafeInteger(saved?.best) && saved.best >= 0 ? saved.best : 0;
  audio.muted = saved?.muted === true;
} catch {
  // Private previews can disable local storage.
}

function save() {
  try { sdkStorage.setItem(storageSlot, JSON.stringify({ best, muted: audio.muted })); }
  catch { /* Storage is optional during preview. */ }
}

function hud() {
  get("score").textContent = format.format(game.score);
  get("best").textContent = format.format(best);
  get("combo").textContent = game.combo ? `${game.combo}×` : "—";
  get("stage-name").textContent = stageTitle(game.level, game.stage);
  get("goal").textContent = game.stage.goal ? `${game.lines} / ${game.stage.goal} lines` : `${game.lines} lines cleared`;
  get("progress").hidden = !game.stage.goal;
  get("progress").max = game.stage.goal || 1;
  get("progress").value = Math.min(game.lines, game.stage.goal);
}

function syncSound() {
  const button = get("sound");
  const label = audio.muted ? "Unmute sound" : "Mute sound";
  button.setAttribute("aria-pressed", String(audio.muted));
  button.setAttribute("aria-label", label);
  button.title = label;
}

function syncOverlay(focus = false) {
  const { phase, level, stage, score } = game;
  const open = phase !== "playing" && revealTimer <= 0;
  overlay.hidden = !open;
  playUi.inert = phase !== "playing";
  canvas.tabIndex = phase === "playing" ? 0 : -1;
  if (!open) {
    if (focus && phase === "playing") canvas.focus({ preventScroll: true });
    return;
  }

  const title = get("panel-title");
  const copy = get("panel-copy");
  const finalStage = level === STAGES.length - 1;
  get("mode-row").hidden = phase !== "ready";
  get("retry").hidden = phase !== "paused" && phase !== "win";
  get("menu").hidden = phase === "ready";
  if (phase === "ready") primary.dataset.action = "start";
  else delete primary.dataset.action;

  if (phase === "ready") {
    title.replaceChildren("BLOCK BLAST ", Object.assign(document.createElement("span"), { textContent: "MASTER" }));
    copy.textContent = "Fit the shapes. Clear the lines. Keep the combo alive.";
    primary.textContent = "Play";
  } else if (phase === "paused") {
    title.textContent = "PAUSED";
    copy.textContent = stageTitle(level, stage);
    primary.textContent = "Resume";
  } else if (phase === "win") {
    title.textContent = finalStage ? "MASTERWORK COMPLETE" : "STAGE CLEARED";
    copy.textContent = `${game.lines} lines cleared · ${format.format(score)} points`;
    primary.textContent = finalStage ? "Play Endless" : "Next stage";
  } else {
    title.textContent = "NO MOVES LEFT";
    copy.textContent = `${format.format(score)} points · ${game.lines} lines cleared`;
    primary.textContent = "Try again";
  }
  if (focus) primary.focus({ preventScroll: true });
}

function clearAim() {
  const pointer = aim?.pointer;
  aim = null;
  if (pointer != null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
}

function begin(level, phase = "playing") {
  clearAim();
  revealTimer = 0;
  selected = level;
  mode.value = String(level);
  const seed = level < 0 ? Math.floor(Math.random() * 2 ** 32) : 3041 + level * 549;
  game.reset(level, seed, phase);
  renderer.resetEffects();
  get("announcement").textContent = "";
  hud();
  syncOverlay(true);
  if (phase === "playing") audio.play("start");
  return true;
}

function place(slot, x, y, audibleReject = false) {
  const event = game.place(slot, x, y);
  if (!event) {
    if (audibleReject) audio.play("reject");
    return false;
  }
  clearAim();
  renderer.burst(event, x, y);
  audio.play(event.count ? "clear" : "drop", event.count, event.combo);
  if (game.score > best) {
    best = game.score;
    save();
  }
  hud();
  get("announcement").textContent = event.count
    ? `${event.count} ${event.count === 1 ? "line" : "lines"} cleared. ${game.score} points.`
    : `Shape placed. ${game.score} points.`;
  if (game.phase !== "playing") {
    revealTimer = event.count ? .72 : .36;
    syncOverlay();
  }
  return true;
}

function sendAction(action) {
  const type = typeof action === "string" ? action : action?.type;
  const { phase, level } = game;
  switch (type) {
    case "start":
      return begin(phase === "ready" ? selected : level);
    case "restart":
      return begin(level);
    case "pause":
      if (phase !== "playing") return false;
      clearAim();
      game.phase = "paused";
      syncOverlay(true);
      return true;
    case "resume":
      if (phase !== "paused") return false;
      game.phase = "playing";
      syncOverlay(true);
      return true;
    case "next_level":
      return phase === "win" && begin(level + 1 < STAGES.length ? level + 1 : -1);
    case "select_level": {
      if (phase !== "ready" || !Number.isInteger(action?.level) || action.level < 0 || action.level > STAGES.length) return false;
      return begin(action.level - 1, "ready");
    }
    case "menu":
      return begin(level, "ready");
    case "place":
    case "drop":
      return place(action?.slot, action?.x, action?.y);
    default:
      return false;
  }
}

window.__omGame = {
  getState: () => ({
    selfId: player,
    players: { [player]: { connected: true, x: 0, z: 0 } },
    phase: game.phase,
    result: game.phase === "win" || game.phase === "loss" ? game.phase : null,
  }),
  getStats: () => ({
    score: game.score, level: game.level + 1, lines: game.lines, combo: game.combo,
    bestCombo: game.bestCombo, moves: game.moves, best, tick: game.tick,
  }),
  sendAction,
  runSelfTests,
};

STAGES.forEach((stage, i) => mode.add(new Option(stageTitle(i, stage), i)));
mode.add(new Option(ENDLESS.name, -1));
mode.addEventListener("change", () => {
  begin(Number(mode.value), "ready");
  mode.focus({ preventScroll: true });
});

primary.addEventListener("click", () => {
  audio.unlock();
  sendAction({ ready: "start", paused: "resume", win: "next_level", loss: "restart" }[game.phase]);
});
get("retry").addEventListener("click", () => { audio.unlock(); sendAction("restart"); });
get("menu").addEventListener("click", () => sendAction("menu"));
get("pause").addEventListener("click", () => sendAction("pause"));
get("sound").addEventListener("click", () => {
  audio.muted = !audio.muted;
  if (!audio.muted) { audio.unlock(); audio.play("grab"); }
  syncSound();
  save();
});

function position(event) {
  const bounds = canvas.getBoundingClientRect();
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
}

function drag(event) {
  const { x, y } = position(event);
  const lifted = y - (event.pointerType === "touch" ? renderer.cell * RULES.touchLift : 0);
  const target = renderer.anchor(game.hand[aim.slot], x, lifted);
  Object.assign(aim, target, { pointerX: x, pointerY: lifted });
}

canvas.addEventListener("pointerdown", event => {
  if (game.phase !== "playing" || aim?.pointer != null || event.button !== 0) return;
  const { x, y } = position(event);
  const slot = renderer.slotAt(x, y);
  if (!game.hand[slot]) return;
  event.preventDefault();
  canvas.focus({ preventScroll: true });
  audio.unlock();
  audio.play("grab");
  canvas.setPointerCapture(event.pointerId);
  aim = { slot, pointer: event.pointerId };
  drag(event);
});
canvas.addEventListener("pointermove", event => {
  if (aim?.pointer === event.pointerId) drag(event);
});
canvas.addEventListener("pointerup", event => {
  if (aim?.pointer !== event.pointerId) return;
  drag(event);
  const { slot, x, y } = aim;
  clearAim();
  place(slot, x, y, true);
});
for (const type of ["pointercancel", "lostpointercapture"]) {
  canvas.addEventListener(type, event => {
    if (aim?.pointer === event.pointerId) clearAim();
  });
}

canvas.addEventListener("keydown", event => {
  if (game.phase !== "playing" || aim?.pointer != null) return;
  const { key } = event;
  if (/^[1-3]$/.test(key)) {
    const slot = Number(key) - 1;
    if (!game.hand[slot]) return;
    event.preventDefault();
    audio.unlock();
    audio.play("grab");
    aim = { slot, x: 0, y: 0 };
  } else if (aim && arrows[key]) {
    event.preventDefault();
    const piece = game.hand[aim.slot];
    const [dx, dy] = arrows[key];
    aim.x = Math.min(SIZE - piece.width, Math.max(0, aim.x + dx));
    aim.y = Math.min(SIZE - piece.height, Math.max(0, aim.y + dy));
  } else if (aim && (key === "Enter" || key === " ")) {
    event.preventDefault();
    place(aim.slot, aim.x, aim.y, true);
  }
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && game.phase === "playing") {
    if (aim) clearAim();
    else sendAction("pause");
  } else if (event.key === "Escape" && game.phase === "paused") {
    sendAction("resume");
  } else if (event.key === "Tab" && !overlay.hidden) {
    const controls = [...overlay.querySelectorAll("button, select")].filter(el => el.getClientRects().length);
    const boundary = event.shiftKey ? controls[0] : controls.at(-1);
    if (!controls.includes(document.activeElement) || document.activeElement === boundary) {
      event.preventDefault();
      (event.shiftKey ? controls.at(-1) : controls[0]).focus();
    }
  }
});

function resize() {
  clearAim();
  renderer.resize(get("board").getBoundingClientRect(), get("tray").getBoundingClientRect());
}

window.addEventListener("resize", resize);
window.addEventListener("blur", clearAim);
document.addEventListener("visibilitychange", () => {
  previousFrame = null;
  if (document.hidden) clearAim();
});

function frame(now) {
  const dt = previousFrame === null ? 0 : Math.min(RULES.maxFrameTime, (now - previousFrame) / 1000);
  previousFrame = now;
  if (!document.hidden) {
    game.update(dt);
    renderer.update(dt);
    if (revealTimer > 0 && (revealTimer -= dt) <= 0) {
      audio.play(game.phase);
      syncOverlay(true);
    }
    renderer.draw(game, aim);
  }
  requestAnimationFrame(frame);
}

syncSound();
hud();
syncOverlay();
resize();
renderer.draw(game, null);
requestAnimationFrame(frame);
bootstrapGameSdk('block-blast-master');
