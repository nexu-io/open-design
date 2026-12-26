import { flows, platforms } from "../model/index.ts";
import { features, parity } from "../model/features.ts";
import { statuses, type Case, type Report, type Result } from "./results.ts";
import { readFileSync } from "node:fs";

const labels = { pass: "通过", fail: "失败", blocked: "被挡", "not-run": "未跑", invalid: "互斥" };
const evidence = { simulated: "模拟", electron: "Electron", packaged: "安装包", signed: "签名包" };
const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const badge = (s: Result["status"]) => `<b class="${s}">${labels[s]}</b>`;
const flow = (c: Case) => c.flow ? flows[c.flow] : "未指定";
const platform = (c: Case) => c.platform ?? "未指定";
const text = (c: Case) => [c.id, c.suite, flow(c), platform(c), JSON.stringify(c.axes ?? {})].join(" · ");

export function featureMap(cases: Case[]) {
  return Object.entries(features).map(([key, [name, test]]) => {
    const linked = cases.filter(c => c.features?.includes(key) || c.axes?.feature === key || c.id === key);
    const executed = linked.filter(c => ["fail", "pass"].includes(c.status));
    const gaps = parity.includes(key) ? platforms.slice(1).filter(p =>
      !executed.some(c => c.platform === p && c.attempts.some(a =>
        ["pass", "fail"].includes(a.status) && ["packaged", "signed"].includes(a.evidence)))) : [];
    return { key, name, test, linked, executed, gaps };
  });
}

export function html(report: Report, images: Map<Result["steps"][number], string>) {
  const { cases, counts } = report;
  const options = (values: string[]) => [...new Set(values)].map(v => `<option>${esc(v)}</option>`).join("");
  const list = (rows: Case[]) => rows.map(c =>
    `<a href="#c${cases.indexOf(c)}">${esc(c.id)} · ${labels[c.status]}</a>`).join("，") || "无";
  const matrix = [...new Set(cases.map(flow))].map(f => {
    const group = cases.filter(c => flow(c) === f);
    return `<tr><th>${f}</th>${[...platforms,"未指定"].map(p => {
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
<title>OpenDesign · 发版回归</title><style>${readFileSync(new URL("style.css", import.meta.url), "utf8")}</style>
<main><header>OpenDesign　/　桌面客户端</header><h1>发版回归 · ${report.total} 项</h1>
<code>${esc(report.commit)}</code><p>${!report.expected ? "未提供期望清单，无法判断缺测" :
    "计划 " + report.expected + " 项 · " + (report.errors.length ? "门禁未通过" : "门禁通过")}</p>
<section>${statuses.map(s => `<div>${badge(s)}<strong>${counts[s]}</strong></div>`).join("")}</section>
${report.errors.length ? `<details><summary>门禁问题 · ${report.errors.length}</summary>${report.errors.map(esc).join("<br>")}</details>` : ""}
<h2>流程与平台</h2><div class="scroll"><table><tr><th>流程</th>${[...platforms,"未指定"].map(p => `<th>${p}</th>`).join("")}</tr>
${matrix}</table></div><p>— 表示没有列入的用例。重试出现过失败仍计失败。证据等级由执行方声明。</p>
${["not-run","blocked","flaky","waiver"].map((s,i) => {
    const rows = cases.filter(c => s === "flaky" ? c.flaky : s === "waiver" ? c.waiver : c.status === s);
    return `<details><summary>${["未跑","被挡","不稳定","已批准例外"][i]} · ${rows.length}</summary>${list(rows)}</details>`;
  }).join("")}
<h2>功能对照</h2>
<details><summary>未执行功能 · ${mapping.filter(m => !m.executed.length).length}</summary>
${mapping.filter(m => !m.executed.length).map(m => m.name).join("、") || "无"}</details>
<details><summary>全部功能与桌面验收表 · ${mapping.length}</summary>
<p>参考脚本仅供定位。验收表按平台列出缺少安装包或签名包执行记录的项，证据内容仍需人工核对。</p>
${mapping.map(m => `<p><b>${m.name}</b> · ${m.key} ${m.test ? " · 参考 " + m.test : ""}<br>${list(m.linked)}
${m.gaps.length ? "<br>缺包证据 " + m.gaps.join("、") : ""}</p>`).join("")}</details>
<h2>用例 <small id="count">${cases.length}</small></h2>
<nav><input type="search" placeholder="搜索用例或维度" aria-label="搜索">
${[["全部状态",...Object.values(labels)],["全部流程",...cases.map(flow)],["全部平台",...cases.map(platform)],
    ["全部证据",...Object.values(evidence)]].map(([title,...values]) =>
    `<select aria-label="${title}"><option value="">${title}</option>${options(values)}</select>`).join("")}</nav>
${cases.map((c,i) => `<details class="case" id="c${i}" data-filter="${esc(JSON.stringify([labels[c.status],flow(c),platform(c),c.attempts.map(a => evidence[a.evidence])]))}">
<summary>${badge(c.status)} ${esc(c.id)} ${c.flaky ? " · 不稳定" : ""}<small>${flow(c)} · ${platform(c)} · ${c.suite ?? "未指定"} · ${[...new Set(c.attempts.map(a => evidence[a.evidence]))].join("/") || "无证据"}</small></summary>
<code>${esc(text(c))}</code>
${c.waiver ? `<p>例外至 ${c.waiver.expires} · ${esc(c.waiver.reason)}</p>` : ""}
${c.attempts.map(a => `<p>第 ${a.attempt} 次 · ${badge(a.status)} · ${a.ms} ms · ${evidence[a.evidence]} · <code>${a.commit}</code></p>
${esc(a.reason ?? "")}<ol>${a.steps.map(s => `<li>${badge(s.status)} ${esc(s.name)}
${images.has(s) ? `<img loading="lazy" alt="步骤截图" src="${images.get(s)}">` : ""}</li>`).join("")}</ol>`).join("") || "<p>未收到执行记录</p>"}</details>`).join("")}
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
