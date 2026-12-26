import * as fs from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
const repo = resolve(import.meta.dirname, "../../../../../..");
const operations =
  /\b(?:rm|rmdir|unlink|rename|copyFile|cp|writeFile|write|writev|appendFile|truncate|ftruncate|mkdir|mkdtemp|link|symlink|chmod|chown|open|createWriteStream|writeIfMissing|clearStorageData|clearData|clearAuthCache|clearCache|setSavePath|setSaveDialogOptions|trashItem|moveItemToTrash|DatabaseSync|SafeJsonFile|renamex_np|remove)(?:Sync)?\b/;
export function scan(transform = (_path, text) => text) {
  const inventory = {};
  for (const folder of [
    "apps/desktop",
    "packages/desktop-adapters",
    "packages/desktop-core",
    "packages/bridge-contract",
  ]) {
    const dir = join(repo, folder, "src");
    for (const name of fs.readdirSync(dir, { recursive: true }).sort()) {
      if (!/\.[cm]?[jt]sx?$/.test(name)) continue;
      const path = folder + "/src/" + name.replaceAll("\\", "/");
      const text = transform(path, fs.readFileSync(join(dir, name), "utf8"));
      const aliases = new Map();
      for (const [, op, alias] of text.matchAll(/\b(\w+)\s+as\s+(\w+)/g))
        if (operations.test(op)) aliases.set(alias, op);
      const sites = [];
      for (const m of text.matchAll(/\b(\w+)(?:["']\])?\s*(?:\?\.)?\s*(?:<[^;()]*>)?\s*\(/g)) {
        const op = aliases.get(m[1]) ?? m[1];
        if (!operations.test(op)) continue;
        const line = text
          .slice(text.lastIndexOf("\n", m.index) + 1, text.indexOf("\n", m.index + m[0].length))
          .trim();
        if (
          line.startsWith("//") ||
          /\b(?:process\.(?:stdout|stderr)\.write|window\.open|function (?:open|link)|link\(t\()/.test(line)
        )
          continue;
        if (op === "open" && !aliases.has(m[1]) && !/from ["'](?:node:)?fs/.test(text)) continue;
        sites.push(op + "-" + createHash("sha256").update(line.replace(/\s+/g, " ")).digest("hex").slice(0, 12));
      }
      if (sites.length) inventory[path] = sites;
    }
  }
  return inventory;
}
export function audit(keys, transform) {
  const rules = JSON.parse(fs.readFileSync(new URL("./ownership.json", import.meta.url)));
  const live = scan(transform);
  for (const path of new Set([...Object.keys(live), ...Object.keys(rules)])) {
    const r = rules[path];
    if (
      !r?.owner?.trim() ||
      !keys.has(r.test) ||
      !live[path] ||
      JSON.stringify(live[path]) !== JSON.stringify(r.sites)
    )
      throw Error("Review file ownership and executable case for " + path);
  }
}
