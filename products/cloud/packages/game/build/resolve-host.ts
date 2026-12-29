import { globSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { normalizePath, type Plugin } from "vite";

const game = resolve(import.meta.dirname, "..");
const repo = resolve(game, "../..");
const host = resolve(game, "src/host");
const artworkIndex = normalizePath(resolve(repo, "packages/design-system/index.js"));

export interface HostMapping {
  /** Exact path from the repository root, including the extension. */
  from: string;
  /** Adapter relative to the owning mappings.ts file. */
  to: string;
  /** Required runtime exports. Type-only exports stay on the Studio side. */
  exports: readonly string[];
}

export const gameResolve = {
  dedupe: ["react", "react-dom", "react-router", "@opendesignai/contracts", "@opendesignai/shell-sdk"],
  alias: [
    { find: /^@openmotion\/observability\/(.+)$/, replacement: resolve(repo, "packages/observability/$1.ts") },
    { find: "@openmotion/observability", replacement: resolve(repo, "packages/observability/index.ts") },
    { find: "canvas", replacement: resolve(repo, "studio/src/shims/canvasBrowserStub.js") },
    { find: /^\/design-system\//, replacement: normalizePath(resolve(repo, "packages/design-system")) + "/" },
  ],
};

function sourceFile(root: string, file: string, allowData = false) {
  const path = realpathSync(resolve(root, file));
  if (isAbsolute(file) || !path.startsWith(realpathSync(root) + sep) || (!/\.[cm]?[jt]sx?$/.test(path) && !(allowData && path.endsWith(".json")))) {
    throw new Error("Invalid Game mapping path: " + file);
  }
  return normalizePath(path);
}

export async function readHostMappings(directory = host) {
  const mappings = new Map<string, HostMapping>();
  for (const fragment of globSync("*/mappings.ts", { cwd: directory }).sort()) {
    const file = resolve(directory, fragment);
    const entries: readonly HostMapping[] = (await import(pathToFileURL(file).href)).default;
    for (const entry of entries) {
      const from = sourceFile(repo, entry.from, true);
      const to = sourceFile(dirname(file), entry.to);
      if (from !== artworkIndex && !["studio/src/", "shared/", "tracking/"].some((prefix) => from.startsWith(normalizePath(repo) + "/" + prefix))) {
        throw new Error("Not a Studio dependency: " + entry.from);
      }
      if (mappings.has(from)) throw new Error("Duplicate Game host mapping: " + entry.from);
      if (!entry.exports.length) throw new Error("Missing Game host exports: " + entry.from);
      mappings.set(from, { from, to, exports: entry.exports });
    }
  }
  return mappings;
}

export async function resolveHost(directory = host): Promise<Plugin> {
  const mappings = await readHostMappings(directory);
  return {
    name: "game:resolve-host",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (!importer || (!source.startsWith(".") && !isAbsolute(source))) return;
      const parent = normalizePath(importer);
      if (parent.includes("/node_modules/")) return;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!resolved || resolved.external) return resolved;
      const file = normalizePath(resolved.id.split("?")[0]);
      const mapping = mappings.get(file);
      if (!mapping || (file === artworkIndex && parent === mapping.to)) return resolved;
      if (file.endsWith(".json") && parent === mapping.to && source.endsWith("?url&no-inline")) return resolved;
      if (file !== normalizePath(resolved.id)) this.error("Unexpected query on Game host dependency: " + source);
      return mapping.to;
    },
    moduleParsed(module) {
      for (const entry of mappings.values()) {
        if (entry.to !== normalizePath(module.id)) continue;
        for (const name of entry.exports) {
          if (!module.exports.includes(name)) this.error(entry.to + " must export " + name + " for " + entry.from);
        }
      }
    },
  };
}
