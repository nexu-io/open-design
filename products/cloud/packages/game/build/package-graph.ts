import { resolve } from "node:path";
import { normalizePath, type Plugin } from "vite";
import { isLegacyInput } from "./legacy-inputs.ts";
import pkg from "../package.json" with { type: "json" };

// Keep literal package names in the regular expressions used for subpath exports.
export const peers = Object.keys(pkg.peerDependencies).map((peer) => {
  const literal = peer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("^" + literal + "(?:/|$)");
});
export const isPeer = (id: string) => peers.some((peer) => peer.test(id));

export function gamePackageGraph(assets?: Set<string>): Plugin {
  let building = true;
  function forbiddenInput(id: string) {
    const file = normalizePath(id.split("?")[0].replace(/^\0/, ""));
    if (/\/node_modules\/(?:three|@google\/model-viewer)\//.test(file)) return "Isolated model renderer";
    if (isLegacyInput(file)) return "Legacy Studio, editor, auth, or campaign input";
    // The dev shell serves its own peers. Only the library bundle must externalize them.
    if (!building) return;
    const dependency = file.split("/node_modules/").at(-1) ?? "";
    if (file !== dependency && isPeer(dependency)) return "Bundled host peer";
  }

  return {
    name: "game:package-graph",
    configResolved(config) {
      building = config.command === "build";
      for (const name of ["vite:css", "vite:asset-import-meta-url"]) {
        const hook = config.plugins.find((plugin) => plugin.name === name)?.transform;
        if (!hook || typeof hook === "function") throw new Error(`Cannot inspect dependencies of ${name}`);
        const transform = hook.handler;
        hook.handler = async function (...args) {
          const dependencies = new Set<string>();
          const context: typeof this = Object.create(this);
          context.addWatchFile = (file) => {
            assets?.add(file);
            dependencies.add(file);
            this.addWatchFile(file);
          };
          const result = await transform.apply(context, args);
          for (const file of dependencies) {
            const reason = forbiddenInput(file);
            if (reason) this.error(`${reason}: ${file} from ${args[1]}`);
          }
          return result;
        };
      }
    },
    load: {
      order: "pre",
      handler(id) {
        const reason = forbiddenInput(id);
        if (reason) this.error(reason + ": " + id);
        return null;
      },
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        for (const output of Object.values(bundle)) {
          if (output.type !== "asset") continue;
          for (const source of output.originalFileNames) {
            const file = resolve(this.environment.config.root, source);
            const reason = forbiddenInput(file);
            if (reason) this.error(`${reason}: ${file} in ${output.fileName}`);
          }
        }
      },
    },
  };
}
