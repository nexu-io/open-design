import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { RULES, STAGES, TASKS } from "./config.js";
import { createGame, runSelfTests } from "./game.js";
import { createRenderer } from "./renderer.js";
import { createAudio } from "./audio.js";

const byId = (id) => document.getElementById(id);
const root = byId("game");
const canvas = byId("world");
const title = byId("title");
const playfield = byId("playfield");
const dialog = byId("dialog");
const overlay = byId("overlay");
const picker = byId("chapter");
const sound = byId("sound");
const pause = byId("pause");
const wallet = byId("wallet");
const status = byId("status");
const clock = byId("clock");
const combo = byId("combo");
const goal = byId("goal");
const orders = byId("orders");
const progress = byId("progress");
const ticket = byId("ticket");
const promptLabel = byId("prompt-label");
const prompt = byId("prompt");
const promptIcon = byId("prompt-icon");
const upgrade = byId("upgrade");
const decision = byId("decision");
const announcement = byId("announce");
const titleArt = byId("title-art");
const shiftArt = byId("shift-art");
const stageNumber = byId("stage-number");
const stageName = byId("stage-name");
const caption = byId("stage-caption");
const audio = createAudio();
const renderer = createRenderer(canvas);
const game = createGame((event) => {
  renderer.onEvent(event);
  audio.play(event);
  if (event.kind === "miss") announcement.textContent = event.label;
});
const STORAGE_SLOT = "comeback-life-quest-muted";
let muted = false;
let last = 0;
let overlayMode = "";
let lastPhase = "";
let lastOrder = -1;
let focusBeforeDialog;

function dispatch(action) {
  const handled = game.sendAction(action);
  if (handled) render();
  return handled;
}

window.__omGame = {
  getState: game.getState,
  getStats: game.getStats,
  sendAction: dispatch,
  runSelfTests,
};

const chapterNumber = (chapter) => String(chapter + 1).padStart(2, "0");
const taskIcon = (task) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + task.icon + "</svg>";
const primary = (action, label) => '<button type="button" class="primary" data-action="' + action + '">' + label + '<span aria-hidden="true">→</span></button>';
const secondary = (action, label) => '<button type="button" class="secondary back" data-action="' + action + '">' + label + "</button>";

for (const [index, stage] of STAGES.entries()) {
  picker.add(new Option(chapterNumber(index) + " · " + stage.name, String(index + 1)));
}
byId("tasks").innerHTML = TASKS.map((task, index) =>
  '<button type="button" class="task" data-action="serve_' + task.id + '" aria-keyshortcuts="' + (index + 1) + '">' +
  '<span class="task-mark">' + taskIcon(task) + "</span>" + task.name + "</button>"
).join("");

function applyMute() {
  audio.setMuted(muted);
  sound.setAttribute("aria-pressed", String(muted));
  sound.setAttribute("aria-label", muted ? "Unmute sound" : "Mute sound");
}
try { muted = sdkStorage.getItem(STORAGE_SLOT) === "1"; } catch {}
applyMute();

function resize() {
  const slot = title.hidden ? shiftArt : titleArt;
  renderer.resize(root.getBoundingClientRect(), slot.getBoundingClientRect());
}

function renderClock(view) {
  const seconds = Math.ceil(view.seconds) + "s";
  if (clock.textContent !== seconds) clock.textContent = seconds;
  clock.toggleAttribute("data-urgent", view.seconds <= 8);
}

function renderRush(view) {
  const active = view.rush > 0;
  const label = active ? "Rush order · bonus cash" : "Customer order";
  if (promptLabel.textContent !== label) {
    promptLabel.textContent = label;
    ticket.toggleAttribute("data-rush", active);
  }
  if (active) ticket.style.setProperty("--rush-left", 100 * view.rush / view.stage.rush.seconds + "%");
}

function renderDialog(view, mode) {
  if (mode === overlayMode) return;
  const wasOpen = Boolean(overlayMode);
  overlayMode = mode;
  overlay.hidden = !mode;
  title.inert = playfield.inert = byId("sound").parentElement.inert = Boolean(mode);
  if (!mode) {
    if (wasOpen && focusBeforeDialog?.offsetParent && !focusBeforeDialog.disabled) focusBeforeDialog.focus();
    else if (wasOpen) (view.phase === "title" ? picker : byId("tasks").firstElementChild).focus();
    return;
  }
  if (!wasOpen) focusBeforeDialog = document.activeElement;

  const { stage, chapter } = view;
  const heading = (kicker, headingText, copy) => "<small>" + kicker + '</small><h2 id="dialog-title">' + headingText + "</h2><p>" + copy + "</p>";
  if (mode === "choice") {
    const upgradeHint = view.lookingGood ? "Your prep is paying off." : "Build a 3-order streak or buy a skill to make this profitable.";
    const payoff = view.lookingGood ? "+$" + stage.bonus + " net · +6 reputation" : "−$" + Math.ceil(stage.stake / 3) + " net · +2 reputation";
    dialog.innerHTML = heading("Market opportunity", "Make your move", stage.caption + " " + upgradeHint) +
      '<button type="button" class="secondary choice" data-action="side_hustle"><strong>' + stage.choices[0] +
      "</strong><span>Free · +$" + Math.ceil(stage.bonus / 3) + ' · +3 reputation</span></button>' +
      '<button type="button" class="secondary opportunity choice" data-action="invest"' + (view.cash < stage.stake ? " disabled" : "") +
      "><strong>" + stage.choices[1] + "</strong><span>Requires $" + stage.stake + " · " + payoff + "</span></button>" +
      secondary("cancel_decision", "Back to work");
  } else if (mode === "paused") {
    dialog.innerHTML = heading("Shift paused", stage.name, stage.caption) +
      primary("resume", "Resume") + secondary("restart", "Restart chapter") + secondary("title", "Chapter select");
  } else if (mode === "victory") {
    const finale = chapter === STAGES.length - 1;
    dialog.innerHTML = heading("Chapter " + chapterNumber(chapter) + " complete", finale ? "You own the night." : "Shift cleared!",
      stage.closing + " You finished with $" + view.cash + " and " + view.rep + " reputation.") +
      (finale ? primary("title", "Chapter select") : primary("next_level", "Next chapter")) +
      (finale ? secondary("restart", "Replay finale") : secondary("title", "Chapter select"));
  } else {
    const missing = [];
    if (view.cash < stage.cashGoal) missing.push("$" + (stage.cashGoal - view.cash) + " more");
    if (view.rep < stage.repGoal) missing.push(stage.repGoal - view.rep + " more reputation");
    if (!view.decision) missing.push("a market decision");
    dialog.innerHTML = heading("Shift over", "The market closed.", "You still needed " + missing.join(", ") + ".") +
      primary("restart", "Try again") + secondary("title", "Chapter select");
  }
  dialog.focus();
}

function render() {
  const view = game.view();
  const { chapter, stage, phase } = view;
  const isTitle = phase === "title";
  root.dataset.phase = phase;
  title.hidden = !isTitle;
  playfield.hidden = isTitle;
  pause.hidden = isTitle;
  picker.value = String(chapter + 1);
  if (!isTitle) {
    wallet.textContent = "$" + view.cash;
    status.textContent = view.rep;
    renderClock(view);
    renderRush(view);
    stageNumber.textContent = chapterNumber(chapter) + "/" + STAGES.length;
    stageName.textContent = stage.name;
    caption.textContent = stage.caption;
    caption.hidden = view.served > 0;
    combo.hidden = view.streak < RULES.streakBonusEvery;
    combo.textContent = view.streak + "× streak";
    goal.textContent = "Goal $" + stage.cashGoal + " · " + stage.repGoal + " rep";
    orders.textContent = view.served + (view.served < stage.unlockAt ? "/" + stage.unlockAt : "") + " orders";
    progress.style.width = 100 * Math.min(1, view.cash / stage.cashGoal, view.rep / stage.repGoal) + "%";
    const task = TASKS[view.order];
    if (view.order !== lastOrder || phase !== lastPhase) {
      prompt.textContent = task.order;
      promptIcon.innerHTML = taskIcon(task);
      // The visible cue also supplies context to keyboard and screen-reader users.
      if (phase === "playing" && !view.choosing) announcement.textContent = task.order;
      lastOrder = view.order;
    }
    upgrade.disabled = view.skill >= RULES.skillLimit || view.cash < view.upgradeCost;
    upgrade.textContent = view.skill === RULES.skillLimit ? "Skill maxed" : "Upgrade skill · $" + view.upgradeCost;
    upgrade.title = "+$" + RULES.skillBonus + " per order";
    decision.disabled = view.served < stage.unlockAt || Boolean(view.decision);
    decision.textContent = view.decision ? "Move made" : view.served < stage.unlockAt ? "Deal at " + stage.unlockAt + " orders" : "Make a deal";
  }
  renderDialog(view, view.choosing ? "choice" : ["paused", "victory", "gameover"].includes(phase) ? phase : "");
  if (phase !== lastPhase) {
    resize();
    lastPhase = phase;
  }
}

root.addEventListener("click", (event) => {
  if (event.target.closest("#sound")) {
    muted = !muted;
    applyMute();
    if (!muted) audio.unlock();
    try { sdkStorage.setItem(STORAGE_SLOT, muted ? "1" : "0"); } catch {}
    return;
  }
  const button = event.target.closest("[data-action]");
  if (button) {
    audio.unlock();
    dispatch(button.dataset.action);
  }
});
picker.addEventListener("change", () => dispatch({ type: "select_stage", chapter: Number(picker.value) }));
canvas.addEventListener("pointerdown", () => audio.unlock());

window.addEventListener("keydown", (event) => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  const { phase, choosing } = game.view();
  if (event.key === "Tab" && overlayMode) {
    const buttons = [...dialog.querySelectorAll("button:not(:disabled)")];
    const focus = document.activeElement;
    if (event.shiftKey && (focus === buttons[0] || focus === dialog)) {
      event.preventDefault();
      buttons.at(-1)?.focus();
    } else if (!event.shiftKey && focus === buttons.at(-1)) {
      event.preventDefault();
      buttons[0]?.focus();
    }
    return;
  }
  let action;
  if (event.key === "Escape") {
    if (choosing) action = "cancel_decision";
    else if (phase === "playing") action = "pause";
    else if (phase === "paused") action = "resume";
  } else if (phase === "playing" && !choosing && /^[1-3]$/.test(event.key)) {
    action = { type: "work", task: TASKS[Number(event.key) - 1].id };
  }
  if (action) {
    event.preventDefault();
    audio.unlock();
    dispatch(action);
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) dispatch("pause");
});

function frame(now) {
  const dt = last ? Math.min(RULES.maxDelta, Math.max(0, (now - last) / 1000)) : 0;
  last = now;
  const before = game.view();
  game.update(dt);
  const view = game.view();
  if (view.phase !== before.phase) render();
  else if (view.phase === "playing") {
    if (Math.ceil(view.seconds) !== Math.ceil(before.seconds)) renderClock(view);
    if (view.rush !== before.rush) renderRush(view);
  }
  renderer.draw(dt, view);
  requestAnimationFrame(frame);
}

window.addEventListener("resize", resize);
render();
requestAnimationFrame(frame);
bootstrapGameSdk('comeback-life-quest');
