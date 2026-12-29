import { bootstrapGameSdk } from './sdk.js';
import { RULES, STAGES } from "./config.js";
import { createGame, runSelfTests } from "./game.js";
import { createRenderer } from "./renderer.js";
import { createAudio } from "./audio.js";

const byId = (id) => document.getElementById(id);
const root = byId("game");
const title = byId("title");
const play = byId("play");
const briefing = byId("briefing");
const sheet = byId("sheet");
const sheetContent = byId("sheet-content");
const announcer = byId("announcement");
byId("chapter-count").textContent = STAGES.length;
const renderer = createRenderer(byId("world"));
const audio = createAudio();
const game = createGame(render);

window.__omGame = { getState: game.getState, getStats: game.getStats, sendAction: game.sendAction, runSelfTests };

const fullAmount = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const compactAmount = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
const money = (amount) => "$" + (amount < 1000 ? fullAmount : compactAmount).format(Math.abs(amount));
const signedMoney = (amount) => (amount < 0 ? "−" : amount ? "+" : "") + money(amount);
const number = (index) => String(index + 1).padStart(2, "0");
const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);

let sheetMode = "";
let lastPhase;
let lastStep;

const primary = (action, label) => `<button class="primary" type="button" data-action="${action}">
  <span>${escape(label)}</span><span aria-hidden="true">→</span></button>`;
const textAction = (action, label) => `<button class="text-action" type="button" data-action="${action}">${escape(label)}</button>`;

function resize() {
  const slot = title.hidden ? byId("play-art") : byId("title-art");
  renderer.resize(root.getBoundingClientRect(), slot.getBoundingClientRect());
}

function renderBrief(state, stage) {
  let label;
  let heading;
  let content;
  if (state.step === "decision") {
    label = `Chapter ${number(state.level)} / ${STAGES.length} · Decision`;
    heading = stage.title;
    content = `<p class="copy">${escape(stage.brief)}</p><div class="options">${stage.choices.map(([choice], index) =>
      `<button class="option" type="button" data-action="choose" data-index="${index}"><span class="index" aria-hidden="true">${"ABC"[index]}</span>${escape(choice)}</button>`).join("")}</div>`;
  } else if (state.step === "task") {
    label = "Delivery";
    heading = "Close the deal";
    content = `<p class="copy">${escape(state.outcome)}</p>
      <p class="task-line${state.feedback ? " warning" : ""}">${escape(state.feedback || "Tap the tasks in order to collect your payout.")} · ${state.task}/${stage.tasks.length}</p>
      <div class="options">${game.taskOrder().map((index) => {
        const complete = index < state.task;
        const hint = state.feedback && index === state.task;
        return `<button class="option${hint ? " active" : ""}" type="button" data-action="task" data-index="${index}"${complete ? " disabled" : ""}>
          <span class="index" aria-hidden="true">${complete ? "✓" : "◇"}</span>${escape(stage.tasks[index])}
          ${complete ? '<span class="meta">Done</span>' : hint ? '<span class="meta">Next</span>' : ""}</button>`;
      }).join("")}</div>`;
  } else if (state.step === "invest") {
    label = "Capital allocation";
    heading = "Put your cash to work";
    content = `<p class="copy">Deal closed for ${money(state.earned)}. Ventures grow when delivery is clean and board trust is at least ${RULES.ventureTrust}%.</p>
      <div class="options">${game.investments().map(({ id, name, amount, rate }) => {
        const forecast = amount ? `${rate < 0 ? "−" : "+"}${Math.round(Math.abs(rate) * 100)}% on ${money(amount)}` : "No risk";
        return `<button class="option" type="button" data-action="invest" data-id="${id}"><span class="index" aria-hidden="true">◇</span>
          <span>${escape(name)}</span><span class="meta">${forecast}</span></button>`;
      }).join("")}</div>`;
  } else {
    const next = STAGES[state.level + 1];
    label = "Chapter complete";
    heading = next ? `Promoted to ${next.rank}` : "Face the final vote";
    content = `<p class="copy">${next ? `Next chapter · ${escape(next.title)}` : "The board is ready to value your stake."}</p>
      <p class="result-line"><span>Deal payout</span><strong>${signedMoney(state.earned)}</strong></p>
      <p class="result-line"><span>Investment return</span><strong>${signedMoney(state.gain)}</strong></p>
      ${primary("next_level", next ? "Next chapter" : "See the verdict")}`;
  }
  const active = document.activeElement;
  const keepFocus = briefing.contains(active);
  const activeIndex = active?.dataset.index;
  briefing.innerHTML = `<p class="eyebrow">${label}</p><h2 id="brief-heading" tabindex="-1">${escape(heading)}</h2>${content}`;
  if (keepFocus) {
    const control = lastStep === state.step && activeIndex !== undefined
      ? Array.from(briefing.querySelectorAll("button")).find((button) => button.dataset.index === activeIndex && !button.disabled)
      : null;
    (control || byId("brief-heading")).focus({ preventScroll: true });
  }
  if (lastStep !== state.step) briefing.scrollTop = 0;
}

function showSheet(mode, state) {
  if (sheetMode === mode && sheet.open) return;
  sheetMode = mode;
  if (mode === "stages") {
    sheetContent.innerHTML = `<div class="sheet-heading"><h2 id="sheet-heading">Pick a starting chapter</h2>
      <button class="close" type="button" data-action="close" aria-label="Close chapter picker">×</button></div>
      <p class="copy">Start from the bottom or jump ahead with chapter funding.</p>
      <div class="chapter-list">${STAGES.map((stage, index) => `<button class="option${index === state.level ? " active" : ""}"
        type="button" data-action="select_stage" data-level="${index + 1}" aria-pressed="${index === state.level}">
        <span class="index" aria-hidden="true">${number(index)}</span>
        <span><strong>${escape(stage.title)}</strong><small>${escape(stage.rank)}</small></span></button>`).join("")}</div>`;
  } else if (mode === "paused") {
    sheetContent.innerHTML = `<h2 id="sheet-heading">Career paused</h2><div class="sheet-actions">${primary("resume", "Resume")}
      ${textAction("restart", "Restart run")}${textAction("title", "Title screen")}</div>`;
  } else {
    const win = mode === "victory";
    sheetContent.innerHTML = `<p class="eyebrow">${win ? "Comeback complete" : "Run ended"}</p>
      <h2 id="sheet-heading">${win ? "Billionaire CEO" : "The board has spoken"}</h2>
      <p class="copy">${win ? "The board backs your plan. You keep the chair and cross the billion-dollar mark." : escape(state.failure)}</p>
      <p class="result-line"><span>Final net worth</span><strong>${money(state.cash)}</strong></p>
      <p class="result-line"><span>Deals closed</span><strong>${state.deals}</strong></p>
      <div class="sheet-actions">${primary("restart", "Play again")}${textAction("title", "Title screen")}</div>`;
  }
  if (!sheet.open) sheet.showModal();
  else sheet.querySelector("button")?.focus();
  sheet.scrollTop = 0;
}

function closeSheet() {
  sheetMode = "";
  if (sheet.open) sheet.close();
}

function render(state, { event, amount }) {
  const stage = STAGES[state.level];
  const atTitle = state.phase === "title";
  title.hidden = !atTitle;
  play.hidden = atTitle;
  if (atTitle) {
    byId("selected-stage").textContent = `${number(state.level)} · ${stage.title}`;
    if (sheetMode !== "stages" || state.phase !== lastPhase) closeSheet();
  } else {
    byId("rank").textContent = stage.rank;
    byId("wealth").textContent = money(state.cash);
    byId("trust").textContent = state.trust + "%";
    byId("trust").classList.toggle("low", state.trust < 35);
    byId("place").textContent = stage.place;
    const progress = byId("progress");
    progress.setAttribute("aria-valuenow", state.level + 1);
    progress.setAttribute("aria-valuemax", STAGES.length);
    progress.setAttribute("aria-valuetext", `Chapter ${state.level + 1} of ${STAGES.length}`);
    progress.innerHTML = STAGES.map((_, index) => `<i class="${index < state.level ? "done" : index === state.level ? "current" : ""}"></i>`).join("");
    renderBrief(state, stage);
    if (state.phase === "playing") closeSheet();
    else showSheet(state.phase, state);
  }
  if (atTitle || event === "start") renderer.clear();
  if (lastPhase !== state.phase || lastStep !== state.step) {
    resize();
    if (state.phase === "playing" && lastPhase !== "playing" && lastPhase !== "paused") {
      byId("brief-heading").focus({ preventScroll: true });
    }
    if (atTitle && lastPhase && lastPhase !== "title") title.querySelector("button").focus({ preventScroll: true });
  }
  if (event !== "refresh") {
    const message = ({
      decision: () => `+${amount}% trust`,
      setback: () => state.step === "review" ? signedMoney(amount) : `−${Math.abs(amount)}% trust`,
      task: () => amount > 1 ? `${amount}× combo` : "Task cleared",
      deal: () => signedMoney(amount),
      invest: () => amount ? signedMoney(amount) : "Cash held",
      promote: () => stage.rank,
      win: () => "Billionaire CEO",
    })[event]?.();
    if (message || event === "loss") {
      if (state.feedback) announcer.textContent = state.feedback;
      else if (state.phase === "playing") announcer.textContent = message || "";
      renderer.burst(message, event === "setback" || event === "loss", ["deal", "promote", "win"].includes(event));
    }
    audio.play(event, amount);
  }
  lastPhase = state.phase;
  lastStep = state.step;
}

root.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const { action, id, index, level } = button.dataset;
  if (action === "sound") {
    const enabled = audio.toggle();
    button.textContent = enabled ? "Sound on" : "Sound off";
    button.setAttribute("aria-pressed", enabled);
    return;
  }
  audio.wake();
  if (action === "stages") return showSheet("stages", game.read());
  if (action === "close") return closeSheet();
  if (action === "select_stage") closeSheet();
  game.sendAction({ type: action, id, index: Number(index), level: Number(level) });
});

sheet.addEventListener("cancel", (event) => {
  event.preventDefault();
  if (sheetMode === "paused") game.sendAction("resume");
  else if (sheetMode === "stages") closeSheet();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !sheet.open && game.getState().phase === "playing") {
    game.sendAction("pause");
  }
});

const observer = new ResizeObserver(resize);
observer.observe(root);
render(game.read(), { event: "refresh" });

let previousTime;
function frame(time) {
  const dt = previousTime === undefined ? 0 : Math.min(RULES.maxFrameTime, Math.max(0, (time - previousTime) / 1000));
  previousTime = time;
  game.step(dt);
  renderer.draw(dt, game.read());
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('ceo-comeback-sim');
