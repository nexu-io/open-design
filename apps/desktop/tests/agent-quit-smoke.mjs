// Linux Electron under Xvfb with a disposable HOME and CLAUDE_CONFIG_DIR.
import { app, BrowserWindow, dialog } from "electron";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync, watch } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrapDesktopShell } from "../dist/main.js";
import { attachLocalAgents } from "../dist/agent-connect.js";
import { attachQuit } from "../dist/quit.js";
import { endpoint } from "@open-design/desktop-adapters";

const home = homedir();
assert.ok(home.startsWith(tmpdir() + "/"));
const config = join(home, ".claude");
assert.equal(process.env.CLAUDE_CONFIG_DIR, config);
const stalled = process.argv.at(-1) === "timeout";
const file = join(config, ".claude.json");
const root = join(home, "desktop");
app.setPath("userData", root);
mkdirSync(config, { recursive: true });
mkdirSync(join(home, ".local/bin"), { recursive: true });
writeFileSync(file, "{}", { flag: "wx" });
writeFileSync(join(home, ".local/bin/claude"), `#!/bin/sh
case "$1 $2" in
  "--version ") echo 1.0.0 ;;
  "mcp --help") echo add ;;
  "mcp add")
    printf '%s' '{"mcpServers":{"opendesign":{"type":"http","url":"${endpoint}"}}}' > "$CLAUDE_CONFIG_DIR/.claude.json"
    touch "$CLAUDE_CONFIG_DIR/started"
    exec sleep 20 ;;
  "mcp remove")
    sleep ${stalled ? 15 : 0.3}
    printf '{}' > "$CLAUDE_CONFIG_DIR/.claude.json" ;;
  *) exit 1 ;;
esac
`, { mode: 0o700, flag: "wx" });

app.whenReady().then(async () => {
  const runtime = bootstrapDesktopShell(root);
  const win = new BrowserWindow({ show: false });
  const [menu] = attachLocalAgents(win, false, runtime, () => true);
  const quit = attachQuit(win, runtime, { directCount: 0, children: new Set(), closing: false, disposeFeedback() {} });
  const draft = { draftId: "editor", revision: 1, payloadJson: '"saved text"', updatedAtMs: 1234 };
  runtime.shellStore.saveDraft(draft);
  const started = Promise.withResolvers();
  const watcher = watch(config, (_, name) => { if (name === "started") started.resolve(); });
  let signal;
  dialog.showMessageBox = async (_, options) => {
    signal = options.signal;
    assert.equal(options.defaultId, 0);
    assert.ok(["Check Claude Code", "Add and sign in"].includes(options.buttons[1]));
    return { response: 1 };
  };
  const timer = setTimeout(() => app.exit(2), 9000);
  void menu.click();
  await started.promise;
  watcher.close();
  let closes = 0, installed = false;
  win.on("close", () => { closes++; });
  // A modal sheet disables its parent while the confirmed add is still running.
  win.setEnabled(false);
  assert.equal(win.isEnabled(), false);
  await delay(250);
  assert.equal(signal.aborted, false);
  win.setEnabled(true);
  let notice;
  dialog.showMessageBox = async (_, options) => {
    notice = options.message;
    return { response: 0 };
  };
  assert.equal(await quit(async () => { installed = true; }), false);
  assert.match(notice, /^(Update paused|更新已暂停)/);
  assert.equal(signal.aborted, false);
  assert.equal(installed, false);
  assert.deepEqual(runtime.shellStore.getDraft("editor"), draft);
  assert.equal(closes, 0);
  assert.equal(runtime.getState().quit.phase, "Idle");
  const start = performance.now();
  app.once("quit", (_, code) => {
    clearTimeout(timer);
    assert.equal(code, 0);
    const elapsed = performance.now() - start;
    assert.ok(elapsed < 6000);
    if (stalled) assert.ok(elapsed >= 3500);
    assert.equal(readFileSync(file, "utf8") === "{}", !stalled);
    assert.equal(readdirSync(join(root, "agent-backups")).length, stalled ? 1 : 0);
    console.log("PASS agent quit", stalled ? "timeout" : "rollback", Math.round(elapsed), "ms");
  });
  if (stalled) app.quit();
  else win.close();
}).catch(error => { console.error(error); app.exit(1); });
