import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { normalizePath, type Plugin } from "vite";
import postcss from "postcss";
import { isPeer } from "./package-graph.ts";
import pkg from "../package.json" with { type: "json" };

const game = resolve(import.meta.dirname, "..");
const repo = resolve(game, "../..");

function repoPath(path: string) {
  const name = relative(repo, path);
  if (isAbsolute(name) || name === ".." || name.startsWith(".." + sep)) {
    throw new Error("Game input outside repository: " + path);
  }
  return normalizePath(name);
}

function digest(bytes: Buffer | string) {
  return createHash("sha256").update(bytes).digest("hex");
}

// Preserve resolved edges, including host substitutions and lazy modules.
// Original repository paths keep relative imports inside the audit tree.
export function auditPackage(hosted: boolean, assets: Set<string>): Plugin {
  const root = resolve(game, "out", hosted ? "hosted" : "npm");
  return {
    name: "game:audit",
    apply: "build",
    writeBundle(options, bundle) {
      if (resolve(options.dir ?? "") !== resolve(game, hosted ? "out/hosted/dist" : "dist")) return;
      const src = resolve(root, "src");
      rmSync(src, { recursive: true, force: true });
      const sources: Record<string, string> = {};
      const media: Record<string, string> = {};
      const dependencies: Record<string, string> = {};
      function save(name: string, bytes: Buffer | string) {
        const target = resolve(src, name);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, bytes);
        sources[name] = digest(bytes);
      }
      function capture(path: string) {
        const name = repoPath(path);
        if (sources[name] || media[name] || dependencies[name]) return;
        repoPath(realpathSync(path));
        const bytes = readFileSync(path);
        if (name.split("/").includes("node_modules")) dependencies[name] = digest(bytes);
        else if (/\.(?:avif|webp|svg|m4a|webm|mp4)$/i.test(name)) media[name] = digest(bytes);
        else {
          save(name, bytes);
          // Tailwind expands these before Vite reports the stylesheet graph.
          if (name.endsWith(".css")) postcss.parse(bytes, { from: path }).walkAtRules("import", rule => {
            const local = /^["'](\.[^"']+)["']/.exec(rule.params);
            if (local) capture(resolve(dirname(path), local[1]));
          });
        }
      }
      function label(id: string) {
        return isAbsolute(id) ? repoPath(id) : id;
      }
      const graph = Object.fromEntries([...this.getModuleIds()].sort().map(id => {
        const info = this.getModuleInfo(id)!;
        let source;
        if (!isPeer(id)) {
          if (isAbsolute(id)) {
            const path = id.split("?")[0];
            capture(path);
            source = repoPath(path);
          } else {
            if (info.code == null) throw new Error("Missing Game module: " + id);
            source = "virtual/" + digest(id) + ".js";
            save(source, info.code);
          }
        }
        return [label(id), { source, imports: info.importedIds.map(label), lazy: info.dynamicallyImportedIds.map(label) }];
      }));
      for (const file of [...assets].sort()) capture(file);
      const chunks = Object.fromEntries(Object.values(bundle).filter(item => item.type === "chunk")
        .map(chunk => [chunk.fileName, chunk.moduleIds.map(label)]));
      const locks = Object.fromEntries(["package-lock.json", "packages/game/package-lock.json"]
        .map(file => [file, digest(readFileSync(resolve(repo, file)))]));
      const json = (file: string, value: unknown) => writeFileSync(resolve(root, file), JSON.stringify(value, null, 2) + "\n");
      json("sources.json", { sources, media, dependencies, locks, graph, chunks });
      json("package.json", {
        name: pkg.name, version: pkg.version, private: pkg.private, type: pkg.type, license: pkg.license,
        exports: pkg.exports, peerDependencies: pkg.peerDependencies,
        files: pkg.files,
      });
      writeFileSync(resolve(root, "open-design.json"), readFileSync(resolve(game, "open-design.json")));
      if (!hosted) {
        writeFileSync(resolve(root, "product.json"), readFileSync(resolve(game, "product.json")));
        writeFileSync(resolve(root, "LICENSE"), readFileSync(resolve(repo, "LICENSE")));
      }
    },
  };
}
