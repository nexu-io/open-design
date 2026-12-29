import type { Plugin } from "vite";
import manifest from "../open-design.json" with { type: "json" };
import pkg from "../package.json" with { type: "json" };

// Mirrors the browser import map in od-platform/registry/motion-delivery.ts.
// Each subpath negotiates the range of the package that owns it.
export const sharedSpecifiers = [
  "react", "react/jsx-runtime", "react/jsx-dev-runtime", "react/compiler-runtime",
  "react-dom", "react-dom/client", "react-router", "react-router/dom",
  "@opendesignai/contracts", "@opendesignai/shell-sdk", "@opendesignai/shell-sdk/react",
];

export function sharedRange(id: string): string {
  if (sharedSpecifiers.includes(id)) {
    for (const [name, range] of Object.entries(pkg.peerDependencies)) {
      if (id === name || id.startsWith(name + "/")) return range;
    }
  }
  throw new Error("Unsupported Game host import: " + id);
}

export function hostedGame(): Plugin {
  return {
    name: "game:hosted",
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const chunks: Record<string, unknown> = {};
        const shared = new Map<string, string>();
        const styles = Object.keys(bundle).filter(file => file.endsWith(".css"));
        if (styles.length !== 1) throw new Error("Expected one hosted Game stylesheet");
        const local = (id: string) => {
          if (Object.hasOwn(bundle, id)) return true;
          shared.set(id, sharedRange(id));
          return false;
        };
        // Manifest keys are output filenames. This makes imports resolvable
        // directly by the gateway traversal, including split shared chunks.
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== "chunk") continue;
          chunks[chunk.fileName] = {
            file: chunk.fileName,
            ...(chunk.isEntry && { isEntry: true, css: styles }),
            imports: chunk.imports.filter(local),
            dynamicImports: chunk.dynamicImports.filter(local),
          };
        }
        const emit = (fileName: string, data: unknown) =>
          this.emitFile({ type: "asset", fileName, source: JSON.stringify(data, null, 2) + "\n" });
        emit(".vite/manifest.json", chunks);
        emit(".vite/game.json", { manifest, shared: Object.fromEntries([...shared].sort()) });
      },
    },
  };
}
