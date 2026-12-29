import { resolve } from "node:path";
import { build } from "vite";

// Run the real package pipeline, including lazy chunks, without writing dist.
try {
  await build({
    configFile: resolve(import.meta.dirname, "../vite.config.ts"),
    build: { lib: { entry: resolve(import.meta.dirname, "workspace.ts") }, write: false },
  });
} catch (error) {
  if (!error.errors?.length) throw error;
  for (const failure of error.errors) console.error(failure.message);
  process.exitCode = 1;
}
