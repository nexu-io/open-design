import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { API } from "typescript/sync";
import * as ts from "typescript/ast";

export const rules = {
  "navigation-turn": "取消导航的同一调用栈不得用加载状态决定是否重试",
  "silent-save": "保存失败不能被空 catch 吞掉",
  "install-proof": "安装成功不能只依据路径存在",
  "ansi-path": "安装路径不能通过 ANSI 文件接口传递",
};
const roots = ["apps/desktop/src", "packages/desktop-core/src", "packages/desktop-adapters/src", "packaging"];
export function files() {
  return roots.flatMap(root => readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(e => e.isFile() && /\.(?:[cm]?[jt]s|cs|nsi|nsh|ps1|command|sh|cmd|py|applescript)$/.test(e.name) &&
      !/\.(test|integration)\./.test(e.name) && !/smoke\.mjs$/.test(e.name))
    .map(e => join(e.parentPath,e.name).replaceAll("\\","/"))).sort();
}
export function sources() {
  return files().map(path => [path, readFileSync(path, "utf8")]);
}
export function visit(tree, fn) {
  function walk(node) { fn(node); node.forEachChild(walk); }
  walk(tree);
}
function name(node) {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
}
function immediate(block, fn) {
  function walk(node) {
    if (ts.isFunctionLikeDeclaration(node)) return;
    if (ts.isCallExpression(node)) fn(name(node.expression), node);
    node.forEachChild(walk);
  }
  walk(block);
}
const writes = /^(?:writeFile|writeFileSync|saveDraft|savePreferences|saveOptions|upsertOutbox|writeOfflinePackageAtomic)$/;
const installation = /^(?:isInstalled|alreadyInstalled|hasInstallation|installed|checkInstalled)$/i;
const exists = node => node && ts.isCallExpression(node) && name(node.expression) === "existsSync";

export function scan(input = sources()) {
  const hits = [];
  const api = new API();
  try {
    for (const [file, source] of input) {
      const add = (rule, offset) => hits.push({ rule, file, line: source.slice(0, offset).split("\n").length });
      if (/\.(?:cs|nsi|nsh|ps1)$/i.test(file)) {
        const clean = source.replace(/^\s*(?:#|;|\/\/).*$/gm, s => s.replace(/[^\n]/g, " "));
        for (const match of clean.matchAll(/\b(?:CreateFile|MoveFile(?:Ex)?|CopyFile(?:Ex)?|DeleteFile|GetFullPathName|GetFileAttributes|ShellExecute|CreateProcess)A\b|CharSet\s*=\s*CharSet\.Ansi[^\]]*\]\s*[^;]+\bstring\s+(?:path|file)\b/gi))
          add("ansi-path", match.index);
        for (const match of clean.matchAll(/\bfunction\s+Test-(?:Installed|Installation)\s*(?:\([^)]*\))?\s*\{\s*(?:return\s+)?(?:Test-Path\s+(?:-(?:Literal)?Path\s+)?\$[\w.]+|\[IO\.Directory\]::Exists\([^)]*\))\s*\}/gi))
          add("install-proof", match.index);
      }
      if (!/\.[cm]?[jt]s$/.test(file)) continue;
      using parsed = api.createSourceFile(file, source);
      visit(parsed.sourceFile, node => {
        const report = rule => add(rule, node.pos + (source.slice(node.pos,node.end).match(/^\s*/)?.[0].length ?? 0));
        if (ts.isBlock(node) || ts.isSourceFile(node)) {
          // Only a direct cancellation statement in this block starts a check.
          // Stop at a new async turn. Nested functions have their own clocks.
          let cancelled = false;
          for (const statement of node.statements) {
            const call = ts.isExpressionStatement(statement) && statement.expression;
            if (call && ts.isCallExpression(call) && name(call.expression) === "preventDefault") {
              cancelled = true; continue;
            }
            if (!cancelled) continue;
            if (ts.isReturnStatement(statement) && !statement.expression) break;
            if (call && ts.isAwaitExpression(call)) break;
            immediate(statement, (method, op) => {
              if (method === "isLoading" || method === "isLoadingMainFrame") add("navigation-turn", op.expression.end);
            });
          }
        }
        if (ts.isCatchClause(node) && !node.block.statements.length && !node.parent.finallyBlock) {
          immediate(node.parent.tryBlock, method => { if (writes.test(method)) report("silent-save"); });
        }
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
            node.expression.name.text === "catch") {
          const [handler] = node.arguments;
          const task = node.expression.expression;
          if (handler && ts.isArrowFunction(handler) && ts.isBlock(handler.body) && !handler.body.statements.length &&
              ts.isCallExpression(task) && writes.test(name(task.expression))) report("silent-save");
        }
        if (ts.isFunctionLikeDeclaration(node) && node.body &&
            installation.test(node.name?.text ?? node.parent.name?.text)) {
          const body = node.body;
          const only = ts.isBlock(body) && body.statements.length === 1 && body.statements[0];
          if (exists(body) || (only && ts.isReturnStatement(only) && exists(only.expression))) report("install-proof");
        }
      });
    }
  } finally { api.close(); }
  return hits;
}
