import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { stage } from "../packaging/internal/stage.mjs";
import shell from "../apps/desktop/package.json" with { type: "json" };

it("ships the disabled local agent default and no fixture argument in the desktop entry", t => {
  const root = mkdtempSync(join(tmpdir(), "agent-stage-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  stage(process.cwd(), root, shell.devDependencies.electron);
  const source = (file: string) => readFileSync(join(root, "dist", file), "utf8");
  assert.match(source("local-agents.js"), /const LOCAL_AGENTS_ENABLED = false;/);
  assert.deepEqual(source("electron.js").match(/attachLocalAgents\([^)]+\)/g), ["attachLocalAgents(win, zh, runtime)"]);
});
