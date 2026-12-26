// Review aid only. The runner gates narrow checks, never heuristic warnings.
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { API } from "typescript/sync";
import * as ts from "typescript/ast";
import { sources, visit } from "./checks.mjs";

const effects = [
  [/safe-storage/, "系统无法解开本地保存的信息，用户需要重新登录"],
  [/profile-scripts/, "账号窗口重新打开后缺少编辑保护或重复加载预置脚本"],
  [/coordinate-kernel|reducer\/types/, "退出与账号切换交错时任务被重复执行或界面一直等待"],
  [/demo\.ts/, "沙盒启动失败，演示窗口无法使用"],
  [/\/menu\.ts/, "菜单状态与当前活动窗口不一致"],
  [/publisher|identity\.py/, "安装包被错误拒绝或发布者校验失效"],
  [/legacy|offline\.ts/, "旧项目列表缺项或导出内容不完整"],
  [/account|session\.ts/, "切换后显示了旧账号的项目或错误窗口"],
  [/login-item/, "开机启动选项与系统实际状态不符"],
  [/login|auth\//, "登录未完成或请求落到过期的会话"],
  [/unsent|close\.ts|quit|shutdown/, "窗口误关导致未发文字丢失，或退出一直等待"],
  [/agent-/, "本机工具连接状态错误或配置备份遗留"],
  [/project|studio|menu-navigation/, "打开错误项目或离开尚有草稿的编辑器"],
  [/download|transfer|storage-check|storage-errors/, "保存失败、内容不全或文件出现在错误目录"],
  [/diagnostic|support-menu/, "诊断导出缺失或覆盖已有文件"],
  [/health|telemetry|redaction/, "故障被重复计入或已撤销的上报仍在排队"],
  [/window-|options|preferences|desktop-menu/, "下次启动的窗口位置、主题或偏好不符合已保存值"],
  [/outbox|effect-executor|account-effects/, "任务重复执行或重开后看不到已完成的结果"],
  [/sqlite|data-layout|file-lock|safe-json/, "重启后读不到保存内容或打不开数据库"],
  [/update|policy|next-sync|next-store|read-back/, "错过合适版本，或已撤回的更新仍被安装"],
  [/registration|link\.cs|activation/, "快捷方式不见、启动了其他程序或卸载留下失效入口"],
  [/setup|transaction|beta\.nsi|[Ii]nstall/, "安装中止、回滚失败或卸载移除用户文件"],
  [/packaging/, "安装包缺少文件或下载到与平台不符的版本"],
  [/boot|startup|electron|main\.ts/, "客户端启动失败或持续停在恢复模式"],
  [/deep-link|protocol|external-link|payment|context-menu/, "链接打不开或系统浏览器打开错误页面"],
  [/handle|scope|ipc|capabilit|preload/, "窗口已关闭但旧操作仍有回调，或新窗口无法使用功能"],
  [/index\.ts$/, "调用方无法解析约定接口，启动或保存失败"],
  [/dst\//, "模拟未能暴露真实退出或恢复错误，回归漏报"],
];
const assumptions = {
  input: "输入缺字段、重复到达或属于另一窗口",
  await: "等待返回时请求已取消、对象被替换或账号已切换",
  catch: "遇到占用、断网或格式错误且恢复分支未保留原状态",
  mutate: "提交前另一个写入者已修改目标或操作被中断",
  platform: "系统或架构变化后仍沿用此前平台的行为",
  bound: "机器睡眠、慢盘或慢网络使等待越过时间或次数上限",
  convert: "输入含组合字符、空格、路径别名或无效编码",
  exists: "路径可见但内容不完整、类型不符或属于另一版本",
};
const nativePatterns = {
  input: /\b(?:powershell\.exe|POSIX file|Get-Content|Get-ItemProperty(?:Value)?|GetFolderPath|OpenRead|OpenText|Get-Process|Read\w*|Get-ChildItem|Get-FileHash|Get-AuthenticodeSignature|GetValue|GetAttributes|param|read|plutil|argv|environ|getenv|FileOpen)\b|\$env:\w+|\$(?:EXEPATH|INSTDIR|APPDATA|LOCALAPPDATA|PLUGINSDIR|HOME)\b/gi,
  await: /\b(?:powershell\.exe|WaitForExit|WaitOne|Start-Process|ExecToStack|ExecWait|Exec|subprocess\.run|ditto|osascript)\b/g,
  catch: /\b(?:catch|except|trap|SilentlyContinue)\b|\|\|/gi,
  mutate: /\b(?:renamex_np|move_exclusive|moveItemAtPathToPathError|Move-Item|Copy-Item|Set-Content|SetValue|FileWrite|mkdir|Delete(?:Value)?|Remove[\w-]*|Move|Replace|Copy|Write(?:All\w+|Bytes|Text)?|SetFileInformationByHandle|Set-ItemProperty|New-Item(?:Property)?|Save|rm|mv|cp|ditto|unlink|rename|rmtree|FileWrite\w*|CreateDirectory)\b/gi,
  platform: /\b(?:Darwin|Win32|Windows|IsWindows|macos|arm64|x64|Sysnative|amd64|PROCESSOR_ARCHITECTURE)\b/gi,
  bound: /\b(?:timeout\w*|retry|attempt|WaitOne|WaitForExit|Sleep|delay|Deadline|expiry|backoff|retries)\b/gi,
  convert: /\b(?:POSIX file|Join-Path|Split-Path|GetFullPath|GetDirectoryName|GetFileName\w*|ConvertFrom-Json|ConvertTo-Json|GetBytes|GetString|Encoding|UTF8|ToBase64String|CharSet|Unicode|decode|encode|resolve|basename|dirname|Path|realpath|Replace)\b/gi,
  exists: /\b(?:Test-Path|Exists|Test-Missing|GetAttributes|isfile|isdir|exists|is_file|is_dir|is_symlink|IfFileExists)\b|\s-[defLsx]\s/gi,
};
const calls = {
  input: /^(?:on|once|addEventListener|handle|on\w+|set\w+Handler|loadURL|getURL|getPath|getLocale|fromPartition|parse|safeParse|read\w*|fetch|request|json|get|execFile\w*|spawn\w*|fork|show\w+|get\w+Settings|querySelector\w*|statfs|openSync|open|createReadStream|realpath\w*)$/,
  catch: /^catch$/,
  mutate: /^(?:rm|rmdir|unlink|rename|move|copyFile|link|write|writeFile|truncate|appendFile|mkdir|mkdtemp|chmod|remove|save|delete|destroy|clearStorageData|clearCache|setPath|saveDraft|upsertOutbox|createWriteStream|replaceFile|quarantine\w*|dispose|run)(?:Sync)?$/,
  bound: /^(?:setTimeout|setInterval|timeout|sleepSyncMs|delay|retry|retryHealth|requireTime|requireUpdateTime|within|schedule|boundedProbe|installDeadline)$/,
  convert: /^(?:join|resolve|relative|isAbsolute|normalize|basename|dirname|extname|fileURLToPath|pathToFileURL|realpath|readlink|decodeURI\w*|encodeURI\w*|encode|decode|toString|toLowerCase|toUpperCase|from|byteLength|stringify|parse|path|toLocaleString|canonicalize\w*)(?:Sync)?$/,
  exists: /^(?:exists|access|lstat|stat|isFile|isDirectory|isSymbolicLink|readdir|realpath|fstat)(?:Sync)?$/,
};
const { values: { out } } = parseArgs({ options: { out: { type: "string" } } });
if (!out) throw Error("Use --out DIR");
mkdirSync(out, { recursive: true });
const api = new API();
const rows = [], totals = {};
function score(file, type, description) {
  // Review estimates only. The individually examined chains are ranked in risk.md.
  const frequent = /studio|unsent|download|project|account|session|quit|login|desktop-options|startup|close\./.test(file);
  const routine = /sqlite|update|storage|install|registration|transaction|setup|outbox|window/.test(file);
  const likelihood = (frequent ? 4 : routine ? 3 : 2) - (type === "bound" || type === "catch" ? 1 : 0);
  const critical = /unsent|quit|account|safe-json|sqlite|legacy|transaction|setup|registration|install|studio|outbox|update|startup/.test(file);
  const loss = /(?:rename|unlink|remove|delete|draft|write|truncate|exchange|save)/i.test(description);
  const impact = critical && (loss || type === "await" || type === "exists") ? 5 : critical || loss ? 4 : frequent ? 3 : 2;
  return [likelihood,impact,likelihood * impact];
}
try {
  for (const [path, text] of sources()) {
    const impact = effects.find(([re]) => re.test(path))?.[1] ?? "桌面功能不可用或操作未生效";
    const counts = totals[path] = Object.fromEntries(Object.keys(assumptions).map(k => [k,0]));
    const lines = text.split("\n");
    const starts = [0];
    for (const line of lines) starts.push(starts.at(-1) + line.length + 1);
    const visited = new Set();
    function record(type, pos, scope, action, risk = assumptions[type]) {
      const key = [type,pos].join("/");
      if (visited.has(key)) return;
      visited.add(key);
      const line = starts.findIndex(offset => offset > pos);
      const column = pos - starts[line - 1] + 1;
      const description = [scope, action].filter(Boolean).join(" / ").replace(/[\t\n\r]/g," ").slice(0,88);
      rows.push([path, line, column, type, description, description + " 若" + risk + "，可能导致" + impact + "。"]);
      counts[type]++;
    }
    function native(source, start, scope) {
      let pos = start;
      for (const line of source.split("\n")) {
        const current = /^\s*(?:function|def|Function|(?:public |private )?static \w+)\s+([\w.-]+)/.exec(line);
        if (current) scope = current[1];
        if (!/^\s*(?:#|;|\/\/)/.test(line)) {
          if (current && /\.ps1$/.test(path)) {
            for (const arg of line.matchAll(/\$[A-Za-z]\w*/g)) record("input",pos + arg.index,scope,arg[0]);
          }
          for (const [type, rule] of Object.entries(nativePatterns)) {
            for (const match of line.matchAll(rule)) {
              if (match[0] === "||" && !/\.(?:command|sh)$/.test(path)) continue;
              const limit = type === "bound" && (/\b(?:attempt)\s+-(?:le|eq|ge)\s+(\d+)/i.exec(line)?.[1] ??
                /(?:Sleep|delay|WaitOne|WaitForExit)[ (]+(\d+)/i.exec(line)?.[1]);
              const op = match[0].trim() + (limit ? " " + limit : "");
              record(type, pos + match.index, scope, op);
            }
          }
        }
        pos += line.length + 1;
      }
    }
    if (!/\.[cm]?[jt]s$/.test(path)) { native(text,0,"script"); continue; }
    using parsed = api.createSourceFile(path, text);
    const label = n => n?.name?.text ?? n?.text;
    function operations(body) {
      const methods = new Set();
      function walk(node) {
        if (methods.size === 3 || ts.isFunctionLikeDeclaration(node)) return;
        if (ts.isCallExpression(node)) {
          const name = label(node.expression);
          if (name && /^\w+$/.test(name)) methods.add(name);
        }
        node.forEachChild(walk);
      }
      walk(body);
      return [...methods].join(", ");
    }
    function owner(n) {
      for (let p = n; p; p = p.parent) {
        if (!ts.isFunctionLikeDeclaration(p)) continue;
        if (ts.isCallExpression(p.parent)) {
          const event = p.parent.arguments[0];
          if (event && ts.isStringLiteral(event) && /^[\w-]+$/.test(event.text)) return event.text;
        }
        if (p.name?.text || p.parent.name?.text) return p.name?.text ?? p.parent.name.text;
      }
      return "module";
    }
    visit(parsed.sourceFile, n => {
      const start = n.pos + (/^(?:\s+|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*/.exec(text.slice(n.pos,n.end))?.[0].length ?? 0);
      const add = (type, action, risk) => record(type, start, owner(n), action, risk);
      const arithmetic = expr => {
        const s = expr && text.slice(expr.pos,expr.end).trim();
        return s && /^[\w. ,+*/?():<=>!|-]{1,64}$/.test(s) ? " " + s : "";
      };
      if (ts.isFunctionLikeDeclaration(n) && n.body && n.parameters.length && (n.getModifiers()?.some(m =>
        m.kind === ts.SyntaxKind.ExportKeyword || m.kind === ts.SyntaxKind.PublicKeyword) || ts.isCallExpression(n.parent))) {
        for (const arg of n.parameters) record("input", arg.name.pos, owner(n), arg.name.text ?? "destructure");
      }
      if (ts.isAwaitExpression(n)) {
        const method = label(n.expression.expression) ?? label(n.expression) ?? "await";
        add("await", /^confirm|^show|^ask/.test(method) ? method + " (user decision)" : method,
          /^confirm|^show|^ask/.test(method) ? "用户确认前已有新输入，或确认框属于早先的窗口" :
          /^(?:lstat|stat|access|realpath|open|readlink)$/.test(method) ? "检查结束至使用路径之间文件被移动或替换" :
          /^(?:fetch|request|loadURL|read)$/.test(method) ? "用户已取消或切换项目，旧响应才返回" : undefined);
      }
      if (ts.isForOfStatement(n) && n.awaitModifier) add("await", "for await");
      if (ts.isCatchClause(n)) {
        const body = text.slice(n.block.pos,n.block.end);
        const swallowed = !n.block.statements.length;
        const handling = swallowed ? "empty" : /\bthrow\b/.test(body) ? "throw" :
          /\breturn\b/.test(body) ? "return" : operations(n.block) || "recover / ignore";
        add("catch", (operations(n.parent.tryBlock) || "try") + " -> " + handling,
          swallowed ? "底层操作失败且调用方没有其他提示" : undefined);
      }
      if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
        const method = label(n.expression);
        if (typeof method === "string" && /^\w+$/.test(method)) {
          const receiver = label(n.expression.expression);
          for (const [type, pattern] of Object.entries(calls)) {
            if (!pattern.test(method)) continue;
            if (method === "join" && ts.isPropertyAccessExpression(n.expression) &&
                !/^(?:path|win32|posix|paths)$/.test(receiver) && !/^["'](?:\/|\\\\)["']$/.test(text.slice(n.arguments[0]?.pos, n.arguments[0]?.end).trim())) continue;
            if (method === "resolve" && receiver === "Promise") continue;
            if (method === "from" && receiver !== "Buffer") continue;
            if (method === "get" && !/params|header|query|search|cookie|store|stmt|database|db|session/i.test(receiver)) continue;
            let op = receiver && /^\w+$/.test(receiver) ? receiver + "." + method : method;
            if (method === "catch") {
              const h = n.arguments[0];
              const previous = n.expression.expression;
              const handler = h?.body && (ts.isBlock(h.body) && !h.body.statements.length ||
                h.body.text === "undefined") ? "empty" : h?.body ? operations(h.body) || "fallback" : label(h);
              op = (previous && operations(previous) || "promise") + ".catch -> " + (handler || "unknown");
            }
            if (type === "bound") op += arithmetic(n.arguments[method === "setInterval" ||
              method === "setTimeout" && receiver !== "socket" ? 1 : 0]);
            const event = n.arguments[0];
            if (["on","once","addEventListener","handle"].includes(method) && event &&
                ts.isStringLiteral(event) && /^[\w-]+$/.test(event.text)) op += " " + event.text;
            add(type, op, type === "catch" && op.endsWith("-> empty") ? "异步操作失败且调用方没有其他提示" :
              /^(?:rename|move|link)/.test(method) ? "最后检查后另一程序恢复了同名文件" :
              /^(?:unlink|rm|rmdir)/.test(method) ? "清理时原路径已指向别的文件" :
              /^(?:readFile|readJson)/.test(method) ? "文件被截断或另一进程刚替换了内容" : undefined);
          }
          if (/^(?:URL|TextDecoder|TextEncoder|URLSearchParams)$/.test(method)) add("convert",method);
          if (method === "then" || method === "finally") add("await",method);
          if (method === "open" || method === "openSync") {
            if (/\b(?:O_WRONLY|O_RDWR|O_CREAT|wx|a|w|tempFlags)\b/.test(text.slice(n.pos,n.end))) add("mutate",method);
          }
        }
      }
      if (ts.isPropertyAccessExpression(n) && /^(?:env|argv|stdin|platform|arch|runningUnderARM64Translation)$/.test(n.name.text))
        add(["env","argv","stdin"].includes(n.name.text) ? "input" : "platform", n.name.text);
      if (ts.isStringLiteral(n) && /^(?:darwin|win32|linux|arm64|x64)$/.test(n.text)) add("platform", n.text);
      if ((ts.isIdentifier(n) || ts.isPropertyAccessExpression(n)) &&
          /(?:timeout|deadline|budget|attempts?|retries|retry|backoff|expires|maxRounds|graceMs|delayMs|_MS$)/i.test(label(n))) {
        const p = n.parent;
        if (ts.isVariableDeclaration(p) || ts.isParameterDeclaration(p) || ts.isPropertyAssignment(p) ||
            ts.isBinaryExpression(p) || ts.isForStatement(p) || ts.isConditionalExpression(p)) {
          const limit = p.initializer ?? (p.left === n ? p.right : p.left);
          add("bound", label(n) + arithmetic(limit));
        }
      }
      if (ts.isForStatement(n) && n.condition && /attempt|retr|round|count|limit/i.test(text.slice(n.condition.pos,n.condition.end)))
        add("bound", "loop" + arithmetic(n.condition));
      if (ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n)) {
        const raw = text.slice(start,n.end);
        if (/\$env:|renamex_np|\[IO\.|\bGet-Item\b/.test(raw)) native(raw,start,owner(n));
        if (/\b(UPDATE|INSERT|DELETE|ALTER|DROP|REPLACE)\s+/.test(raw)) add("mutate","SQL");
      }
    });
  }
} finally { api.close(); }
rows.sort((a,b) => a[0].localeCompare(b[0],"en") || a[1]-b[1] || a[2]-b[2]);
// Preserve location lists even when several sites share a hypothesis.
const groups = new Map();
for (const [file,line,column,type,op,description] of rows) {
  const key = [file,type,op,description].join("\t");
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(line + ":" + column);
}
const prioritized = Array.from(groups, ([key,loc]) => [...score(...key.split("\t")), key, loc.join(",")]);
prioritized.sort((a,b) => b[2] - a[2]);
writeFileSync(join(out,"grouped.tsv"), "概率估计\t后果估计\t初筛分\t文件\t类别\t操作\t待核实的假设\t位置\n" +
  prioritized.map(row => row.join("\t")).join("\n") + "\n");
const headings = ["文件","行","列","类别","操作","待核实的假设"];
writeFileSync(join(out,"sites.tsv"), [headings,...rows].map(cols => cols.join("\t")).join("\n") + "\n");
writeFileSync(join(out,"modules.json"),JSON.stringify(totals,null,2));
console.log(Object.keys(totals).length,"files",rows.length,"sites",Object.fromEntries(Object.keys(assumptions).map(type =>
  [type,rows.filter(row => row[3] === type).length])));
