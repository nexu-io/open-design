import { omitStudioSamples } from "./build/samples.ts";
import { productApiPrefix, productBasePath } from "@opendesignai/contracts";
import manifest from "./open-design.json" with { type: "json" };
import tailwindcss from "@tailwindcss/vite";
import { gameLocalePlugin } from "./src/locales/plugin.ts";
import { productCss } from "./build/product-css.ts";
import { gameDefines } from "./build/workspace-inputs.ts";
import { odDevShell } from "@opendesignai/dev-runtime/vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { gamePackageGraph } from "./build/package-graph.ts";
import { gameResolve, resolveHost } from "./build/resolve-host.ts";
import { defineConfig } from "vite";

const entry = "src/App.tsx";

export default defineConfig({
  root: import.meta.dirname,
  publicDir: false,
  css: { postcss: { plugins: [productCss()] }, modules: { generateScopedName: "game-[local]-[hash:base64:6]" } },
  define: gameDefines,
  resolve: gameResolve,
  worker: { plugins: () => [resolveHost(), gamePackageGraph()] },
  optimizeDeps: { entries: [entry] },
  plugins: [
    tailwindcss(), gameLocalePlugin(undefined, productApiPrefix(manifest.name)), omitStudioSamples(),
    resolveHost(),
    gamePackageGraph(),
    react(),
    {
      name: "game:draft-previews",
      configureServer(server) {
        server.middlewares.use((request, _response, next) => {
          const preview = /^\/game-preview-drafts\/([a-z0-9-]+\.mp4)(?:\?.*)?$/.exec(request.url ?? "");
          if (preview) request.url = "/@fs" + resolve(import.meta.dirname, "../../library/game-previews", preview[1]);
          next();
        });
      },
    },
    odDevShell({
      manifestPath: "open-design.json",
      entry: `/${entry}`,
      home: productBasePath(manifest.name),
      strictNegotiation: true,
    }),
  ],
  server: {
    fs: {
      allow: ["studio/src", "studio/public/editor-assets", "packages", "shared", "tracking", "node_modules", "templates/games", "library/game-previews"]
        .map((path) => resolve(import.meta.dirname, "../..", path)),
    },
    host: "127.0.0.1", port: 5173, strictPort: true,
  },
});
