import assert from "node:assert/strict";
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";

// Disposable profiles only. A directory where SQLite expects a journal
// fails storage preflight after armStartup, before any BrowserWindow exists.
// Never replace a file or edit a sentinel to manufacture a crash count.
export function failThreeStarts(data, version, launch) {
  const blocker = join(data, "shell-state.sqlite-journal");
  mkdirSync(blocker);
  try {
    for (let crashes = 1; crashes <= 3; crashes++) {
      const result = launch();
      assert.ifError(result.error);
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /non-regular SQLite path: .*shell-state\.sqlite-journal/);
      const saved = JSON.parse(readFileSync(join(data, "boot-sentinel.json"), "utf8"));
      assert.deepEqual(saved.data, { version, crashes });
    }
  } finally {
    renameSync(blocker, join(data, "failed-start-fixture"));
  }
  console.log("PASS three separate pre-window failures on the upgraded profile");
}
