import { chmodSync, existsSync, linkSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { activationRequest, desktopOptions, endpoint } from "@open-design/desktop-adapters";
import { changeAgent } from "../../../../../packages/desktop-adapters/dist/storage/agent-change.js";
import { createPreloadBridge } from "../../../dist/preload.js";

export const scheme = "opendesign-next";
export const open = scheme + "://open";
export const requests = {
  valid: [open], slash: [open + "/"], malformed: [scheme + ":open"], long: [open + "a".repeat(65536)],
  duplicate: [open, open], encoded: [scheme + "://%256fpen"], newline: [open + "\n"], chinese: [open + "/中文"],
  file: ["file:///example.txt"], web: ["https://example.invalid/"], callback: [scheme + "://callback"],
};

export function link({ variant }) {
  const expected = ["valid", "slash"].includes(variant) ? "open" : "reject";
  if (activationRequest(requests[variant], scheme) !== expected) return "unexpected activation decision";
}

export function drag({ variant }) {
  const sent = [];
  const bridge = createPreloadBridge({ sendSyncDrag: (...args) => sent.push(args) });
  bridge.nativeTransfer.startDrag(variant, "asset");
  if (JSON.stringify(sent) !== JSON.stringify([[variant, "asset"]])) return "drag changed the selected asset";
}

export async function config({ variant, kind }, _, root) {
  const dir = mkdtempSync(join(root, "中文 配置 "));
  const path = join(dir, kind === "agent" ? "agent.json" : "desktop-options.json");
  const original = kind === "agent" ? { mcpServers: { user: { name: "自定义" } } }
    : { writerVersion: 1, minReaderVersion: 1, data: { language: "zh", extra: "自定义" } };
  const mode = variant.slice(kind.length + 1);
  const text = (mode === "bom" ? "\ufeff" : mode === "comment" ? "// user\n" : "") + JSON.stringify(original);
  const linked = ["link", "hardlink"].includes(mode);
  const target = linked ? join(dir, "original.json") : path;
  writeFileSync(target, text);
  if (mode === "link") symlinkSync(target, path, "file");
  if (mode === "hardlink") linkSync(target, path);
  if (mode === "readonly") chmodSync(path, 0o444);
  let calls = 0, saved = false;
  try {
    if (kind === "agent") {
      const cli = async command => {
        calls++;
        if (mode === "readonly") throw Error("readonly");
        const doc = JSON.parse(readFileSync(path));
        if (command === "add") doc.mcpServers.opendesign = { type: "http", url: endpoint };
        else if (command === "remove") delete doc.mcpServers.opendesign;
        else throw Error("unexpected command");
        writeFileSync(path, JSON.stringify(doc));
        if (mode === "interrupted" && command === "add") throw Error("interruption");
      };
      for (const action of ["add", "remove"]) {
        await changeAgent("claude", path, join(dir, "backup"), action, false, cli, new AbortController().signal);
      }
    } else desktopOptions(dir).save({ confirmQuit: true });
    saved = true;
  } catch { /* Verify the preserved bytes independently of the exception. */ }
  finally { if (mode === "readonly" && existsSync(path)) chmodSync(path, 0o600); }
  if (linked && (saved || calls)) return readFileSync(target, "utf8") !== text ? "linked target changed" : "shared path replaced without refusal";
  if (mode === "normal" && !saved) return "ordinary change failed";
  if (mode === "interrupted" && (saved || calls !== 2)) return "failed add not compensated";
  if (kind === "agent" || linked || mode === "readonly") {
    if (readFileSync(target, "utf8") !== text) return "original config changed";
  } else if (mode === "normal") {
    const data = JSON.parse(readFileSync(path)).data;
    if (!data.confirmQuit || data.language !== "zh" || data.extra !== "自定义") return "saved fields lost";
  } else if (!readdirSync(dir).some(name => readFileSync(join(dir, name), "utf8") === text)) return "original bytes lost";
}
