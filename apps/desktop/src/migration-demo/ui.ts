import { app, BrowserWindow, ipcMain, Menu } from "electron";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { atomicJson, hash, readJson, samples, unsupported, validateFixture, type Consent, type FixtureConfig, type Journal, type ProjectManifest } from "./fixture.js";

// This activity UI is built only by the explicit demo bundle builder. It is
// intentionally not reachable from the normal packaged/dev application entry.
const rootArg = process.argv.find(x => x.startsWith("--od-demo-root="));
// A normal Finder launch of the explicitly built fake slot has no extra
// argv. The root is nevertheless constrained by validateFixture.
const executableRoot = dirname(dirname(dirname(dirname(dirname(process.execPath)))));
const paths = validateFixture(rootArg ? rootArg.slice("--od-demo-root=".length) : executableRoot);
if (!process.execPath.startsWith(paths.active + "/Contents/MacOS/")) throw new Error("Not running from fixture slot");
app.setPath("userData", paths.oldData);
app.setPath("sessionData", paths.oldData);
app.commandLine.appendSwitch("use-mock-keychain");
app.setName("Open Design — Migration Demo");
if (!app.requestSingleInstanceLock()) app.exit(0);

const markup = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<title>Open Design · 本地迁移演示</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f5f4f0;color:#282923;font:14px -apple-system,BlinkMacSystemFont,sans-serif}
header{padding:22px 34px;border-bottom:1px solid #deddd7;background:#fff;display:flex;align-items:center;justify-content:space-between}
header b{font-size:18px;letter-spacing:-.5px}.tag{color:#64665b;font-size:12px}
main{max-width:880px;margin:30px auto;padding:0 26px}.banner{background:#243f35;color:#fff;padding:26px;border-radius:16px;display:flex;justify-content:space-between;align-items:center;gap:22px}
h1{font-size:25px;margin:0 0 9px;letter-spacing:-1px}h2{font-size:19px;margin:24px 0 13px}.banner p{margin:0;color:#cbded0;line-height:1.6}
button{font:inherit;cursor:pointer;padding:10px 15px;border-radius:8px;border:1px solid #d6d7ce;background:white;color:#243f35;font-weight:600}
button.primary{background:#d5ed88;border-color:#d5ed88;color:#243026;white-space:nowrap}button:disabled{cursor:default;opacity:.5}
.card{background:white;border:1px solid #e2e1db;border-radius:12px;padding:17px;margin:9px 0;display:flex;gap:15px;align-items:center}.card .tile{width:42px;height:42px;border-radius:9px;background:#e1e8d7;display:grid;place-items:center;font-weight:700;color:#365340}.muted{font-size:12px;color:#666a60;line-height:1.6}.grow{flex:1}.name{font-weight:600;margin-bottom:5px}.notice{border-radius:12px;background:#fff8da;padding:14px;line-height:1.6}
dialog{border:1px solid #d8d9d2;border-radius:16px;padding:24px;width:560px;max-width:94%;box-shadow:0 24px 80px #0003}dialog::backdrop{background:#101a17a0}
dialog h2{margin:0 0 10px}dialog p{line-height:1.5}.check{display:flex;padding:11px 0;border-bottom:1px solid #e6e6df;gap:11px;align-items:center}.check input{accent-color:#315d48;width:17px;height:17px}
.actions{display:flex;gap:8px;justify-content:flex-end;margin-top:20px}.status{margin-top:18px;border:1px solid #ddd;border-radius:12px;background:white;padding:17px;white-space:pre-wrap}.hidden{display:none}
#project{white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow:auto}
</style></head><body>
<header><b>Open Design</b><span class="tag">旧版客户端 · macOS ARM64 · 隔离演示</span></header>
<main>
<section class="banner" id="banner"><div><h1>体验全新的云端工作台</h1><p>保留原应用入口。自主决定是否将兼容项目迁移到 Next。<br>旧版备份与本地项目将保留，可离线恢复。</p></div><button id="activity" class="primary">查看升级活动 →</button></section>
<div id="status" class="status hidden"></div><button id="stop" class="hidden" style="margin-top:10px">取消迁移，继续旧版</button>
<h2>我的本地项目</h2><div id="projects"></div><div class="status hidden" id="project"></div>
<p class="muted">以下为合成项目。此 Demo 不访问真实用户目录、应用、Dock 或账号凭证。云端仅为本机测试服务。</p>
</main>
<dialog id="consent"><h2>升级到 Open Design Next</h2><p>将替换此隔离安装的原位置，保留旧版程序与项目。目标账号由 Next 本机测试会话确认；不会复制旧 token、cookie、钥匙串。</p>
<p><b>选择上传范围（默认不选）</b></p><div id="selection"></div>
<p class="muted">仅上传下列所选项目的单个 index.html 合成文件（ZIP），用于云端导入。在本地测试云保存，恢复不删除云副本。安全的语言和主题偏好仅在新端本机应用，不随项目上传。</p>
<div class="notice">本地 agent 工作区不兼容，留在旧版。可从独立恢复助手回到旧版。</div>
<div class="actions"><button id="cancel">继续旧版</button><button id="only">仅升级、不上传</button><button id="confirm" class="primary" disabled>确认升级并上传</button></div></dialog>
<script>
const api=window.migrationDemo, by=id=>document.getElementById(id);
let items=[], busy=false;
const labels={preflight:'检查旧版安装入口…','stayed-old':'入口或本地预检未通过，继续旧版（未上传）',confirmed:'已确认范围',downloading:'后台下载 Next…',verified:'SHA512 与签名校验通过', 'awaiting-account':'Next 正在确认账号…','account-confirmed':'目标账号已确认','cloud-ready':'所选云项目验证完成','close-old':'关闭旧版，准备原位替换…','backup-intent':'写入恢复点…','backup-created':'旧版备份已保留','bundle-replaced':'原应用位置已替换','entrances-intent':'检查更新入口…','entrances-conflict-before-write':'入口已改变，正在留旧…','entrances-replaced':'模拟入口登记已更新','next-started':'等待 Next 首启回执…',committed:'迁移成功',restored:'已恢复旧版，本地项目保留','restored-entrance-conflict':'旧版已恢复，入口冲突需检查（未覆盖）',failed:'迁移失败，正在恢复…',restoring:'恢复旧版…'};
function text(tag,value,cls){const node=document.createElement(tag);node.textContent=value;if(cls)node.className=cls;return node}
async function boot(){const data=await api.bootstrap();items=data.projects;
  for(const p of [...items,data.unsupported]) {const row=text('div','','card');row.append(text('div',p.title.slice(0,1),'tile'));const col=text('div','','grow');col.append(text('div',p.title,'name'),text('div',p.bytes!==undefined?'兼容 · index.html · '+p.bytes+' B ZIP':p.reason,'muted'));row.append(col);const open=text('button','打开');open.onclick=async()=>{by('project').textContent=await api.project(p.sourceProjectId||p.id);by('project').classList.remove('hidden');setTimeout(()=>api.capture('project'),150)};row.append(open);by('projects').append(row);}
  for(const p of items){const row=text('label','','check');const cb=document.createElement('input');cb.type='checkbox';cb.value=p.sourceProjectId;cb.onchange=()=>by('confirm').disabled=!document.querySelector('input:checked');row.append(cb,text('span',p.title+' · index.html · '+p.bytes+' B ZIP'));by('selection').append(row)}
  await refresh();setTimeout(()=>api.capture('overview'),300);
}
by('activity').onclick=()=>{if(!busy){by('consent').showModal();setTimeout(()=>api.capture('consent'),100)}};
by('cancel').onclick=()=>by('consent').close();
async function submit(ids){if(busy)return;busy=true;by('consent').close();by('activity').disabled=true;try{await api.confirm(ids);by('status').classList.remove('hidden');by('status').textContent='已确认，正在启动后台迁移…'}catch{busy=false;by('activity').disabled=false;by('status').classList.remove('hidden');by('status').textContent='无法启动迁移，请检查演示目录。'}}
by('stop').onclick=()=>{by('stop').disabled=true;void api.cancel()};
by('only').onclick=()=>submit([]);
by('confirm').onclick=()=>submit([...document.querySelectorAll('input:checked')].map(x=>x.value));
async function refresh(){const state=await api.status();if(!state)return;by('activity').disabled=true;by('status').classList.remove('hidden');by('status').textContent=labels[state.phase]||('上传项目：'+state.phase.replace('importing:',''));by('stop').classList.toggle('hidden',!['confirmed','downloading','verified','awaiting-account','account-confirmed','cloud-ready'].includes(state.phase)&&!state.phase.startsWith('importing:'));if(state.error)by('status').textContent+='\\n'+state.error;}
boot();setInterval(refresh,500);
</script></body></html>`;

app.whenReady().then(() => {
  const snapshot = readJson<ProjectManifest[]>(paths.preview);
  const index = join(paths.oldData, "migration-demo.html");
  writeFileSync(index, markup, { mode: 0o600 });
  const window = new BrowserWindow({
    width: 950, height: 750, minWidth: 700, minHeight: 600,
    webPreferences: {
      preload: join(dirname(fileURLToPath(import.meta.url)), "preload.cjs"),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
    },
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: "Open Design", submenu: [{ role: "quit" }] }]));
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", event => event.preventDefault());
  const assertSender = (event: Electron.IpcMainInvokeEvent) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error("Unexpected demo sender");
  };
  const config = readJson<FixtureConfig>(paths.config);
  let requested = false;
  let launchFailure = false;
  ipcMain.handle("migration-demo:bootstrap", event => {
    assertSender(event);
    return { projects: snapshot, unsupported };
  });
  ipcMain.handle("migration-demo:cancel", event => {
    assertSender(event);
    if (existsSync(paths.journal)) {
      const { phase } = readJson<Journal>(paths.journal);
      if (["confirmed", "downloading", "verified", "awaiting-account", "account-confirmed", "cloud-ready"].includes(phase) || phase.startsWith("importing:")) {
        writeFileSync(paths.cancel, "cancel\n", { mode: 0o600 });
      }
    }
  });
  ipcMain.handle("migration-demo:status", event => {
    assertSender(event);
    return existsSync(paths.journal) ? readJson<Journal>(paths.journal) :
      launchFailure ? { phase: "restored", error: "迁移助手未启动，旧版未改变。" } : null;
  });
  ipcMain.handle("migration-demo:project", (event, id: string) => {
    assertSender(event);
    if (id === unsupported.id) return readFileSync(join(paths.projects, unsupported.id, "notes.txt"), "utf8");
    const sample = samples.find(s => s.id === id);
    if (!sample) throw new Error("Unknown fixture project");
    return readFileSync(join(paths.projects, sample.id, sample.file), "utf8");
  });
  ipcMain.handle("migration-demo:capture", async (event, name: unknown) => {
    assertSender(event);
    if (name !== "overview" && name !== "consent" && name !== "project") throw new Error("Invalid capture name");
    const image = await window.webContents.capturePage();
    writeFileSync(join(paths.root, name + ".png"), image.toPNG(), { mode: 0o600 });
  });
  ipcMain.handle("migration-demo:confirm", (event, ids: unknown) => {
    assertSender(event);
    if (requested || existsSync(paths.journal) || !Array.isArray(ids) || ids.some(id => typeof id !== "string") ||
        new Set(ids).size !== ids.length || !ids.every(id => snapshot.some(p => p.sourceProjectId === id))) throw new Error("Invalid selection");
    requested = true;
    const projects = snapshot.filter(p => ids.includes(p.sourceProjectId));
    const consent: Consent = { jobId: randomUUID(), projects, manifestHash: hash("sha256", JSON.stringify(projects)) };
    atomicJson(paths.consent, consent);
    const helper = spawn(config.node, [paths.helper, "run", paths.root, String(process.pid)], {
      detached: true, stdio: "ignore", cwd: paths.root, env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: paths.oldData, TMPDIR: dirname(paths.root) },
    });
    helper.on("error", () => { launchFailure = true; });
    helper.on("exit", code => { if (code !== 0 && !existsSync(paths.journal)) launchFailure = true; });
    helper.unref();
  });
  const interval = setInterval(() => {
    if (existsSync(paths.journal) && readJson<Journal>(paths.journal).phase === "close-old") app.quit();
  }, 400);
  app.on("before-quit", () => clearInterval(interval));
  void window.loadFile(index);
}).catch(() => app.exit(1));
app.on("window-all-closed", () => app.quit());
