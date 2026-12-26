import { flows, platforms } from "../model/index.ts";
import copy from "./zh.json" with { type: "json" };
import { features, parity, featureKeys } from "../model/features.ts";
import { statuses, type Case, type Report, type Result } from "./results.ts";
import { readFileSync } from "node:fs";

const labels = { pass: copy.pass, fail: copy.fail, blocked: copy.blocked, "not-run": copy.unrun, invalid: copy.invalid };
const evidence = { simulated: copy.simulated, electron: "Electron", packaged: copy.packaged, signed: copy.signed };
const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const badge = (s: Result["status"]) => `<b class="${s}">${labels[s]}</b>`;
const flow = (c: Case) => c.flow ? flows[c.flow] : copy.unknown;
const platform = (c: Case) => c.platform ?? copy.unknown;
const text = (c: Case) => [c.id, c.suite, flow(c), platform(c), JSON.stringify(c.axes ?? {})].join(" · ");

export function featureMap(cases: Case[]) {
  const index = cases.map(c => ({ c, keys: featureKeys(c) }));
  return Object.entries(features).map(([key, [name, test]]) => {
    const linked = index.filter(item => item.keys.has(key)).map(item => item.c);
    const executed = linked.filter(c => ["fail", "pass"].includes(c.status));
    const gaps = parity.includes(key) ? platforms.slice(1).filter(p =>
      !executed.some(c => c.platform === p && c.attempts.some(a =>
        ["pass", "fail"].includes(a.status) && ["packaged", "signed"].includes(a.evidence)))) : [];
    return { key, name: name!, test, linked, executed, gaps };
  });
}

export function html(report: Report, images: Map<Result["steps"][number], string>) {
  const { cases, counts } = report;
  const options = (values: string[]) => [...new Set(values)].map(v => `<option>${esc(v)}</option>`).join("");
  const indices = new Map(cases.map((c, i) => [c, i]));
  const list = (rows: Case[]) => rows.map(c =>
    `<a href="#c${indices.get(c)}">${esc(c.id)} · ${labels[c.status]}</a>`).join(copy.separator) || copy.none;
  const matrix = [...new Set(cases.map(flow))].map(f => {
    const group = cases.filter(c => flow(c) === f);
    return `<tr><th>${f}</th>${[...platforms,copy.unknown].map(p => {
      const cell = group.filter(c => platform(c) === p);
      return `<td>${statuses.map(s => {
        const n = cell.filter(c => c.status === s).length;
        return n ? badge(s) + " " + n + " " : "";
      }).join("") || "—"}</td>`;
    }).join("")}</tr>`;
  }).join("");
  const mapping = featureMap(cases);
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>OpenDesign · ${copy.title}</title><style>${readFileSync(new URL("style.css", import.meta.url), "utf8")}</style>
<main><header>OpenDesign　/　${copy.desktop}</header><h1>${copy.title} · ${report.total} ${copy.unit}</h1>
<code>${esc(report.commit)}</code><p>${!report.expected ? copy.noPlan :
    copy.plan + " " + report.expected + " " + copy.unit + " · " + (report.errors.length ? copy.rejected : copy.approved)}</p>
<section>${statuses.map(s => `<div>${badge(s)}<strong>${counts[s]}</strong></div>`).join("")}</section>
${report.errors.length ? `<details><summary>${copy.issues} · ${report.errors.length}</summary>${report.errors.map(esc).join("<br>")}</details>` : ""}
<h2>${copy.matrix}</h2><div class="scroll"><table><tr><th>${copy.flow}</th>${[...platforms,copy.unknown].map(p => `<th>${p}</th>`).join("")}</tr>
${matrix}</table></div><p>— ${copy.legend}</p>
${["not-run","blocked","flaky","waiver"].map((s,i) => {
    const rows = cases.filter(c => s === "flaky" ? c.flaky : s === "waiver" ? c.waiver : c.status === s);
    return `<details><summary>${[copy.unrun,copy.blocked,copy.flaky,copy.waivers][i]} · ${rows.length}</summary>${list(rows)}</details>`;
  }).join("")}
<h2>${copy.mapping}</h2>
<details><summary>${copy.missing} · ${mapping.filter(m => !m.executed.length).length}</summary>
${mapping.filter(m => !m.executed.length).map(m => m.name).join("、") || copy.none}</details>
<details><summary>${copy.allFeatures} · ${mapping.length}</summary>
<p>${copy.hint}</p>
${mapping.map(m => `<p><b>${m.name}</b> · ${m.key} ${m.test ? " · " + copy.reference + " " + m.test : ""}<br>${list(m.linked)}
${m.gaps.length ? "<br>" + copy.missingPackage + " " + m.gaps.join("、") : ""}</p>`).join("")}</details>
<h2>${copy.cases} <small id="count">${cases.length}</small></h2>
<nav><input type="search" placeholder="${copy.placeholder}" aria-label="${copy.search}">
${[[copy.states,...Object.values(labels)],[copy.flows,...cases.map(flow)],[copy.platforms,...cases.map(platform)],
    [copy.levels,...Object.values(evidence)]].map(([title,...values]) =>
    `<select aria-label="${title}"><option value="">${title}</option>${options(values)}</select>`).join("")}</nav>
${cases.map((c,i) => `<details class="case" id="c${i}" data-filter="${esc(JSON.stringify([labels[c.status],flow(c),platform(c),c.attempts.map(a => evidence[a.evidence])]))}">
<summary>${badge(c.status)} ${esc(c.id)} ${c.flaky ? " · " + copy.flaky : ""}<small>${flow(c)} · ${platform(c)} · ${c.suite ?? copy.unknown} · ${[...new Set(c.attempts.map(a => evidence[a.evidence]))].join("/") || copy.noEvidence}</small></summary>
<code>${esc(text(c))}</code>
${c.waiver ? `<p>${copy.until} ${c.waiver.expires} · ${esc(c.waiver.reason)}</p>` : ""}
${c.attempts.map(a => `<p>${copy.attempt} ${a.attempt} ${copy.times} · ${badge(a.status)} · ${a.ms} ms · ${evidence[a.evidence]} · <code>${a.commit}</code></p>
${esc(a.reason ?? "")}<ol>${a.steps.map(s => `<li>${badge(s.status)} ${esc(s.name)}
${images.has(s) ? `<img loading="lazy" alt="${copy.screenshot}" src="${images.get(s)}">` : ""}</li>`).join("")}</ol>`).join("") || "<p>" + copy.noRecord + "</p>"}</details>`).join("")}
</main><script>
const selects = [...document.querySelectorAll("select")], input = document.querySelector("input");
function filter() {
 let n=0;
 for (const row of document.querySelectorAll(".case")) {
   const data=JSON.parse(row.dataset.filter);
   row.hidden=!row.textContent.toLowerCase().includes(input.value.toLowerCase()) ||
     selects.some((s,i)=>s.value && (i===3 ? !data[i].includes(s.value) : data[i]!==s.value));
   if (!row.hidden) n++;
 }
 document.querySelector("#count").textContent=n;
}
document.querySelector("nav").oninput=filter;
document.addEventListener("click", e=>{
 if(e.target.tagName==="A"){
   selects.forEach(s=>s.selectedIndex=0); input.value=""; filter();
   document.querySelector(e.target.hash).open=true;
 }
});
</script></html>`;
}
