import { copyFile, mkdir, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const desktopRoot = dirname(scriptDir);
const uiSrcDir = join(desktopRoot, "ui");
const outDir = join(desktopRoot, "dist", "ui");

async function copyFontsIfPresent() {
  const fontsSrc = join(desktopRoot, "node_modules", "open-design-ui", "dist", "fonts");
  const fontsDst = join(outDir, "fonts");
  try {
    const files = await readdir(fontsSrc);
    await mkdir(fontsDst, { recursive: true });
    for (const file of files) {
      await copyFile(join(fontsSrc, file), join(fontsDst, file));
    }
  } catch {
    // fail-open: fallback to system fonts if optional webfont directory is absent
  }
}

await mkdir(outDir, { recursive: true });

await build({
  entryPoints: [join(uiSrcDir, "main.tsx")],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["chrome130"],
  jsx: "automatic",
  outfile: join(outDir, "workbench.js"),
  loader: {
    ".woff2": "file",
    ".woff": "file",
    ".ttf": "file",
    ".svg": "dataurl",
    ".png": "dataurl",
  },
  assetNames: "assets/[name]-[hash]",
  sourcemap: false,
  minify: false,
  define: {
    "process.env.NODE_ENV": '"production"',
  },
});

await copyFile(join(uiSrcDir, "index.html"), join(outDir, "index.html"));
await copyFontsIfPresent();
