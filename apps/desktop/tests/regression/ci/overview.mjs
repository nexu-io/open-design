// Render a lightweight, offline first-attempt summary even when the strict report rejects a producer.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const groups = ["产品问题", "测试问题", "环境限制", "已知限制"];
const labels = { smoke:"窗口与日常操作", risk:"账号、草稿与任务组合", pairs:"跨功能组合", "edge-files":"文件与下载",
  "edge-windows":"安装路径", "windows-recovery":"安装中断恢复", "windows-moves":"移动保留目录", input:"文字、附件与粘贴",
  chaos:"中断与长时间使用", audit:"保存、导航与安装检查", upgrade:"升级和回退", env:"系统环境",
  native:"系统交互", journey:"安装到卸载", "edge-mac":"Mac 安装边界" };
const states = { pass:"通过",fail:"失败",blocked:"受阻","not-run":"未运行",invalid:"不适用" };
const escape = s => String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const read = file => JSON.parse(readFileSync(file, "utf8"));
export function classify(row) {
  const reason = row.reason || "";
  if (row.status === "blocked" && reason.startsWith("已知限制")) return [3,reason];
  const id = row.id || "";
  if (/^smoke:audit@remount-/.test(id) && reason.includes("(exit 12)"))
    return [3,"切换布局后重新创建的同值输入框，需要网页提供离开保护"];
  if (reason.startsWith("Known limitation") && reason.includes("Node ESM")) return [3,"Mac 安装目录包含反斜杠时无法启动，请移至应用程序目录"];
  if (reason.startsWith("Known limitation") && reason.includes("Mac sandbox")) return [3,"Mac 用户主目录含 ^ 时无法启动"];
  if (reason==="inspection-stale") return [1,"未能准备旧版本的卸载登记，安装步骤尚未开始"];
  if (reason.startsWith("Windows could not launch")) return [2,"系统未能从超长路径启动安装包，未进入安装程序"];
  if (reason==="process-start") return [1,"启动测试进程失败，未取得安装包的退出结果"];
  if (reason==="Existing installation or registration on runner") return [2,"测试机的初始安装状态不符合要求"];
  if (/^smoke:upgrade:/.test(id) && row.status==="fail") {
    if (id.includes(":wal-loss:")) return [0,"人为删除数据库写入日志后最后一笔草稿未恢复，不能据此判断正常升级丢稿"];
    if (/Error 5$|Error 8/.test(reason)) return [0,"数据库被占用或只读时未能打开，还需检查桌面端如何引导恢复"];
    if (/User prompted|Downgrade prompts/.test(reason)) return [0,"读取新版数据时，测试未观察到引导升级的提示"];
    if (/User informed/.test(reason)) return [0,"人为损坏文件后，读取时未观察到提醒，仍需在完整窗口确认"];
    return [0,"异常数据或换版后读取结果不符合预期，需核对具体文件和恢复策略"];
  }
  if (reason === "original config changed") return [0,"目录可写时，只读设置文件仍被替换"];
  if (reason === "shared path replaced without refusal") return [0,"保存设置后两处硬链接不再同步，另一处原文未改变"];
  if (/^native\./.test(id) && row.status==="fail") return [1,"系统交互脚本未确认焦点、菜单或进程结果，需对照截图和脚本日志"];
  if (/Electron display probe/.test(reason)) return [2,"运行机器未完成显示环境探测"];
  if (/sandbox|SIGTRAP|permission unavailable|missing display|No disposable|host ANSI|unable to isolate|requires native packaged|not available on|设备|独占|映射盘|限额卷/i.test(reason))
    return [2,"运行机器缺少所需系统条件，或系统服务未能启动"];
  if (/fixture|before-setup|ownership|未登记|Review file ownership|missing assertion|missing .*run.mjs|syntaxerror|typeerror/i.test(reason))
    return [1,"测试准备、登记或取证不完整，需检查测试脚本"];
  if (row.status === "blocked") return [2,"运行条件未满足，尚未取得可判定的结果"];
  if (row.status === "not-run") return [1,"计划内没有收到结果，需检查作业日志"];
  if (/wrong-content|lost draft|editor contents changed|user-document-removed|payload-mismatch|sentinel|unowned|未发送.*丢失/i.test(reason))
    return [0,"文件、草稿或保存结果与预期不符，需优先核查数据是否完整"];
  if (/Missing guidance|without relevant guidance|missing-.*advice/i.test(reason)) return [0,"操作失败后没有观察到预期的恢复提示"];
  if (/check-navigation-turn|check-ansi-path|check-install-proof|check-silent-save/.test(reason))
    return [0,"代码命中了已登记的导航、保存或安装风险规则"];
  if (/timeout|timed out|^exit |^signal |^Electron |ERR_ASSERTION|未完成|no window|No results/i.test(reason))
    return [1,"测试未能确认界面或进程结果，需要结合日志核实原因"];
  return [0,"行为检查未通过，需对照实际操作和断言复核"];
}
export function overview(root,out,commit,jobs,{ pending = [], review } = {}) {
  const totals = Object.fromEntries(Object.keys(states).map(key=>[key,0]));
  const buckets = groups.map(()=>[]), suites = new Map();
  const platforms = new Map();
  let flaky=0, missing=0;
  for (const job of jobs) {
    const { artifact, suite, os, platform }=job;
    if (pending.includes(artifact)) continue;
    const host = platform.startsWith("win32") ? "Windows" : platform.startsWith("linux") ? "Linux" : platform.endsWith("arm64") ? "Mac 芯片版" : "Mac Intel";
    const summary = platforms.get(host) ?? Object.fromEntries(Object.keys(states).map(key=>[key,0]));
    platforms.set(host,summary);
    const name = host+" · "+(labels[suite] || suite);
    const count = suites.get(name) ?? Object.fromEntries(Object.keys(states).map(key=>[key,0]));
    suites.set(name,count);
    const bundle = join(root,"regression-data-"+os+"-bundle",artifact);
    const dir=existsSync(bundle)?bundle:join(root,artifact);
    const rows=new Map(), planned=new Set();
    function issue(id,reason) { rows.set(id,{id,reason,status:"not-run"}); }
    try {
      const plan=read(join(dir,"expected.json"));
      for(const p of plan.cases ?? plan) planned.add(p.id ?? p);
      if(!planned.size) throw Error();
    } catch { missing++; issue(artifact+".plan","未收到完整用例清单，本项代表一个作业"); }
    const file=join(dir,"results.jsonl");
    if(existsSync(file)) for(const line of readFileSync(file,"utf8").split("\n")) {
      if(!line.trim()) continue;
      try {
        const row=JSON.parse(line);
        if(row.commit!==commit || row.platform!==platform || !Object.hasOwn(states,row.status)) throw Error();
        if(row.attempt===1 && !rows.has(row.id)) rows.set(row.id,{id:row.id,status:row.status,reason:row.reason});
        else if(row.attempt>1 && rows.has(row.id)) {
          const first=rows.get(row.id);
          if(first.status==="fail" && row.status==="pass" && !first.flaky) { first.flaky=true; flaky++; }
        } else throw Error();
      } catch { issue(artifact+".invalid."+rows.size,"记录重复、损坏或版本不符"); }
    }
    if(existsSync(join(dir,"runner-failed"))) {
      const reason = "测试未完成或通过标记不匹配，分片结果待核实";
      for(const row of rows.values()) if(row.status==="pass") {
        row.status="fail"; row.reason=reason; row.review=[1,reason];
      }
      if(!rows.size) issue(artifact+".runner",reason);
    }
    for(const id of planned) if(!rows.has(id)) issue(id,"没有收到首轮结果");
    for(const row of rows.values()) {
      review?.(row,platform);
      totals[row.status]++; count[row.status]++; summary[row.status]++;
      if(["pass","invalid"].includes(row.status)) continue;
      const [g,why]=row.review ?? classify(row);
      buckets[g].push([name,states[row.status],row.id,why,row.reason||"缺少原因",row.flaky?"重测通过，仍保留首次失败":""]);
    }
  }
  mkdirSync(out,{recursive:true});
  const sum=Object.values(totals).reduce((a,b)=>a+b,0);
  const table=(headers,rows)=>'<table><thead><tr>'+headers.map(x=>'<th>'+escape(x)+'</th>').join("")+'</tr></thead><tbody>'+
    rows.map(row=>'<tr>'+row.map(cell=>'<td>'+escape(cell)+'</td>').join("")+'</tr>').join("")+'</tbody></table>';
  const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>OpenDesign 发版检查</title><style>body{font:16px/1.65 system-ui;color:#173042;background:#f5f7f9;max-width:1100px;margin:4vh auto;padding:0 4vw}header,details,section{background:white;padding:1em 1.4em;border-radius:14px;margin:1em 0;overflow:auto}h1{font-size:1.7em}b{color:#ad371c}summary{cursor:pointer;font-weight:bold}table{border-collapse:collapse;width:100%;font-size:14px}td,th{text-align:left;padding:.55em;border-bottom:1px solid #e0e8ee;overflow-wrap:anywhere}td:first-child{min-width:9em}th{white-space:nowrap}small{overflow-wrap:anywhere}</style>
<header>OpenDesign · beta.4<h1>${totals.fail+totals.blocked+totals["not-run"] ? "仍有问题，暂不能发版":"用例已完成，仍需核对完整门禁"}</h1>
${pending.length ? '<p><b>进行中快照</b> · 已收到 '+(jobs.length-pending.length)+' / '+jobs.length+' 份作业结果。其余 '+pending.length+' 份尚未回收，未计入下表。</p>' : ""}
<p>共 ${sum} 项，${totals.pass} 项通过，<b>${totals.fail} 项失败</b>，${totals.blocked} 项受阻，${totals["not-run"]} 项未运行，${totals.invalid} 项不适用。</p>
<small>被测版本 ${escape(commit)}</small></header>
<section><h2>各平台通过情况</h2>${table(["平台",...Object.values(states)],[...platforms].map(([n,c])=>[n,...Object.values(c)]))}
<p>文件名随机检查占比较大。数字表示检查次数，同一个原因可能影响多项检查。</p></section>
<section><h2>已知限制</h2>
<p>只放附件，或切换布局后输入框被替换但文字相同时，离开保护依赖网页。暂不支持网页组件内部的特殊编辑器（Shadow DOM）。</p>
<p>Mac 安装目录含反斜杠、用户主目录含 ^ 时可能无法启动。请使用默认应用程序目录。</p></section>
<section><h2>还没测到的部分</h2>
<p>${["Linux","Windows","Mac 芯片版","Mac Intel"].filter(n=>!platforms.has(n)).map(n=>n+" 未运行。").join("")}真实 Studio 网页由内网机器单独验证。模拟账号、生成和内部安装包不能证明正式服务或签名可用。</p>
<p>${totals.blocked} 项受阻、${totals["not-run"]} 项未运行，都未计入通过。${missing} 个作业缺少清单，每个以一项未运行占位。</p></section>
<details><summary>按功能查看结果</summary>${table(["功能",...Object.values(states)],[...suites].map(([n,c])=>[n,...Object.values(c)]))}</details>
<h2>逐项明细</h2><p>分类依据首轮证据。产品问题中包含待复核线索。重复检查后通过的 ${flaky} 项仍保留首次失败。展开可查看原因。</p>
${groups.map((g,i)=>'<details><summary>'+g+' · '+buckets[i].length+'</summary>'+table(["功能","状态","用例","初步归因","原始反馈","复测"],buckets[i])+'</details>').join("")}</html>`;
  writeFileSync(join(out,"overview.html"),html);
  writeFileSync(join(out,"triage.json"),JSON.stringify({commit,totals,platforms:Object.fromEntries(platforms),flaky,missing,pending,groups,items:buckets}));
  return totals;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [root,out,commit,history]=process.argv.slice(2);
  overview(root,out,commit,read(join(history,"jobs.json")));
}
