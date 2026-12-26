import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { API } from "typescript/sync";
import * as ts from "typescript/ast";

export type Snapshot = Map<string, string>;
export const catalogPath = "apps/desktop/tests/regression/model/features.json";
const roots = ["apps/desktop/src", "apps/desktop/distributions", "packages/bridge-contract/src",
  "packages/desktop-core/src", "packages/desktop-adapters/src", catalogPath];
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 32 << 20 });

// Read Git blobs without checking out or executing either candidate.
export function snapshot(ref?: string): Snapshot {
  if (ref && !/^[a-f0-9]{40}$/.test(ref)) throw Error("Use a full commit SHA");
  const names = (ref ? git("ls-tree", "-r", "--name-only", "-z", ref, "--", ...roots)
    : git("ls-files", "-co", "--exclude-standard", "-z", "--", ...roots)).split("\0")
    .filter(f => /\.(?:[cm]?tsx?|json)$/.test(f));
  if (!ref) return new Map(names.filter(f => existsSync(f)).map(f => [f, readFileSync(f, "utf8")]));
  const data = execFileSync("git", ["cat-file", "--batch"], {
    input: names.map(f => ref + ":" + f + "\n").join(""), maxBuffer: 32 << 20,
  });
  let offset = 0;
  return new Map(names.map(file => {
    const start = data.indexOf(10, offset) + 1;
    const length = Number(data.toString("ascii", offset, start - 1).split(" ")[2]);
    if (!Number.isSafeInteger(length)) throw Error("Cannot read " + file);
    offset = start + length + 1;
    return [file, data.toString("utf8", start, start + length)];
  }));
}

export type Surface = { file: string; digest: string };
export function discover(files: Snapshot) {
  const surfaces = new Map<string, Surface>();
  const dynamic: string[] = [];
  const api = new API();
  try {
    for (const [file, source] of files) {
      if (file === catalogPath) continue;
      const stem = file.replace(/^.*?\/src\//, "").replace(/^apps\/desktop\/distributions\//, "").replace(/\.[^.]+$/, "");
      function add(kind: string, id: string, body: string) {
        const base = [kind, stem, id].join(":");
        let key = base;
        for (let n = 2; surfaces.has(key); n++) key = base + "#" + n;
        surfaces.set(key, { file, digest: createHash("sha256").update(body).digest("hex") });
      }
      if (file.endsWith(".json")) {
        const json = JSON.parse(source);
        if (file.includes("/distributions/")) {
          for (const scheme of json.protocols ?? []) add("link", scheme, scheme);
        } else if (file.startsWith("apps/desktop/src/")) {
          function walk(value: unknown, path: string[]) {
            if (Array.isArray(value) || !value || typeof value !== "object")
              add("copy", path.join("."), JSON.stringify(value));
            else for (const [key, entry] of Object.entries(value)) walk(entry, [...path, key]);
          }
          walk(json, []);
        }
        continue;
      }
      using parsed = api.createSourceFile(file, source);
      const tree = parsed.sourceFile;
      const text = (node?: ts.Node) => node?.getText(tree).trim() ?? "";
      const constants = new Map<string, string>();
      const aliases = new Set(["defineCapability"]);
      function collect(n: ts.Node) {
        if (ts.isVariableDeclaration(n) && n.initializer && ts.isStringLiteralLikeNode(n.initializer))
          constants.set(text(n.name), n.initializer.text);
        if (ts.isImportSpecifier(n) && n.propertyName?.text === "defineCapability") aliases.add(n.name.text);
        n.forEachChild(collect);
      }
      collect(tree);
      function id(n?: ts.Node): string {
        if (!n) return "?";
        if (ts.isStringLiteralLikeNode(n)) return n.text;
        if (ts.isConditionalExpression(n)) return id(n.whenFalse);
        if (ts.isCallExpression(n) && text(n.expression) === "t") return id(n.arguments[1]);
        if (ts.isIdentifier(n) && constants.has(n.text)) return constants.get(n.text)!;
        return text(n).replace(/\s+/g, " ").slice(0, 100);
      }
      function visit(n: ts.Node) {
        const record = (kind: string, key: string) => add(kind, key, text(n));
        if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
          const expr = text(n.expression);
          const method = expr.split(".").at(-1)!;
          const arg = n.arguments?.[0];
          if (aliases.has(method)) {
            const field = arg && ts.isObjectLiteralExpression(arg) &&
              arg.properties.find(p => ts.isPropertyAssignment(p) && id(p.name) === "name");
            if (field && ts.isPropertyAssignment(field)) record("capability", id(field.initializer));
            else dynamic.push(file + " unresolved capability " + id(arg));
          }
          if (["BrowserWindow","BrowserView","WebContentsView"].includes(method)) record("window", method);
          if (["loadURL","loadFile","setWindowOpenHandler","showOpenDialog","showSaveDialog"].includes(method))
            record("page", method + "." + (method === "setWindowOpenHandler" ? "handler" : arg && ts.isObjectLiteralExpression(arg) ? "options" : id(arg)));
          if (/^(ipcMain|ipcRenderer|contextBridge)\./.test(expr) || method === "invokeChannel")
            record("ipc", method + "." + id(arg));
          if (method === "downloadURL") record("download", id(arg));
          if (["on", "once", "addListener"].includes(method) && arg) {
            if (["open-url","second-instance","open-file"].includes(id(arg))) record("link", id(arg));
            if (id(arg) === "will-download") record("download", id(arg));
          }
          if (method === "setAsDefaultProtocolClient") record("link", id(arg));
          if (arg && ["command","macRole","item","link","action"].includes(method) && /menu/.test(stem))
            record("menu", method + "." + id(arg));
          if (method === "toggle" && /options|preferences/.test(stem)) record("setting", id(arg));
        }
        if (ts.isVariableDeclaration(n) && text(n.name) === "pages" && n.initializer && ts.isObjectLiteralExpression(n.initializer))
          for (const prop of n.initializer.properties) if (ts.isPropertyAssignment(prop))
            add("page", id(prop.name) + "." + id(prop.initializer), text(prop));
        if (ts.isPropertyAssignment(n)) {
          const key = id(n.name);
          if (key === "label" || key === "role") add("menu", key + "." + id(n.initializer), text(n.parent));
          if (/preferences|desktop-options/.test(stem) && text(n.initializer).startsWith("z.")) record("setting", key);
        }
        if (ts.isInterfaceDeclaration(n) && ["DesktopPreloadBridge","DesktopNativeTransferBridge","DesktopOptions"].includes(n.name.text))
          for (const member of n.members) if (ts.isMethodSignatureDeclaration(member) || ts.isPropertySignatureDeclaration(member))
            add(stem === "preload" ? "ipc" : "setting", n.name.text + "." + id(member.name), text(member));
        if (ts.isFunctionDeclaration(n) && n.name && n.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) {
          if (/download|updat/i.test(stem + n.name.text) && file.startsWith("apps/desktop/src/"))
            record(/download/i.test(stem + n.name.text) ? "download" : "update", n.name.text);
          if (["attachLinks","activationRequest"].includes(n.name.text)) record("link", n.name.text);
        }
        if (ts.isStringLiteralLikeNode(n) && /^(?::\/\/|opendesign-next(?:-test)?$)/.test(n.text)
            && /protocol-guard|deep-links/.test(stem)) record("link", n.text);
        n.forEachChild(visit);
      }
      visit(tree);
    }
  } finally { api.close(); }
  return { surfaces, dynamic };
}
