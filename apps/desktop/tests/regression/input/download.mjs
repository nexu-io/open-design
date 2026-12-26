import { execFileSync } from "node:child_process";
import { session, utilityProcess } from "electron";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:http";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync, writeFileSync, openSync, closeSync, readSync, statSync, truncateSync } from "node:fs";
import { createDownloadPart, publishDownload, removePart } from "@open-design/desktop-adapters";
import { attachDownloads } from "../../../dist/downloads.js";
import { overwriteSmoke } from "../../download-smoke.mjs";

const names = {
  traversal: "../子目录\\a.png", control: "a\u0001b.png", rtl: "图\u202egnp.exe", empty: "", bare: "报告",
  long: "中".repeat(200) + ".jpg", reserved: "CON.txt", blob: "image.png", data: "data.png", burst: "同名.png",
};
export function filename({ variant }, _, root) {
  const view = { session: new EventEmitter(), getURL: () => "https://open-design.ai/studio/" };
  const win = Object.assign(new EventEmitter(), {
    webContents: view, isDestroyed: () => false, isFocused: () => true, setProgressBar() {},
  });
  const downloads = attachDownloads(win, [], {});
  const url = variant === "data" ? "data:text/plain,test" : (variant === "blob" ? "blob:" : "") + "https://open-design.ai/file";
  const items = [];
  try {
    for (let i = 0; i < (variant === "burst" ? 50 : 1); i++) {
      let options, refused = false;
      const item = Object.assign(new EventEmitter(), {
        getURL: () => url, getFilename: () => names[variant], getInitiatorOrigin: () => "https://open-design.ai",
        isPaused: () => true, setSaveDialogOptions: value => { options = value; }, cancel() {},
      });
      view.session.emit("will-download", { preventDefault: () => { refused = true; } }, item, view);
      if (variant === "data") return refused && !options ? undefined : "unexpected data admission";
      if (!options || refused || !options.properties.includes("showOverwriteConfirmation")) return "missing save consent";
      const name = basename(options.defaultPath);
      if (dirname(options.defaultPath) !== root || !name || /[\\/:*?"<>|\p{Bidi_Control}\p{Cc}]/u.test(name) ||
          Buffer.byteLength(name) > 240 || /^con\./i.test(name) || variant === "long" && !name.endsWith(".jpg") ||
          variant === "bare" && name !== "报告") return "invalid suggested filename";
      items.push(item);
    }
    if (downloads.directCount !== items.length) return "lost concurrent downloads";
    for (const item of items.reverse()) item.emit("done", {}, "cancelled");
    if (downloads.directCount !== 0) return "stuck download";
  } finally { win.emit("closed"); }
}

export async function transfer({ variant }, _, root) {
  const offset = 3 * 1024 ** 3;
  const path = join(root, variant);
  const server = createServer((req, res) => {
    if (variant === "redirect") return res.writeHead(302, { Location: "/other" }).end();
    if (variant === "sparse") {
      if (req.headers.range !== "bytes=" + offset + "-") return res.writeHead(416).end();
      return res.writeHead(206, { "Content-Range": "bytes " + offset + "-" + (offset + 2) + "/" + (offset + 3),
        ETag: '"fixture"', "Content-Length": 3 }).end("end");
    }
    if (variant === "short") return res.writeHead(200, { "Content-Length": 8, Connection: "close" }).end("x");
    res.setHeader("Content-Disposition", "attachment; filename*=UTF-8''%E5%9B%BE.png");
    res.end(variant === "zero" ? "" : "test download");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port + "/";
  let part;
  try {
    if (variant === "copies") { await overwriteSmoke(root, url); return; }
    if (variant === "rfc5987") {
      const profile = session.fromPartition("rfc5987");
      const outcome = Promise.withResolvers();
      profile.once("will-download", (_, item) => {
        const name = item.getFilename();
        item.setSavePath(path);
        item.once("done", (_, state) => outcome.resolve(state === "completed" && name === "图.png"));
      });
      profile.downloadURL(url);
      if (!await outcome.promise || readFileSync(path, "utf8") !== "test download") return "RFC 5987 name or body lost";
      return;
    }
    part = await createDownloadPart(path);
    let partial;
    if (variant === "sparse") {
      writeFileSync(part.path, "start");
      if (process.platform === "win32") execFileSync("fsutil.exe", ["sparse", "setflag", part.path], { stdio: "ignore" });
      truncateSync(part.path, offset);
      partial = { etag: '"fixture"', offset, total: offset + 3 };
    }
    const worker = utilityProcess.fork(fileURLToPath(new URL("../../../dist/download-worker.js", import.meta.url)), [], { env: {}, stdio: "ignore" });
    let outcome;
    worker.on("message", data => { if (data.result) outcome = data.result; });
    worker.once("spawn", () => worker.postMessage({ url, ...part, partial }));
    const [code] = await once(worker, "exit");
    if (code !== 0 || !outcome) return "no worker outcome";
    if (["short", "redirect"].includes(variant)) return outcome === "completed" || existsSync(path) ? "invalid body published" : undefined;
    if (outcome === "completed") await publishDownload(part, path);
    if (outcome !== "completed" || !existsSync(path) || statSync(path).size !== (partial?.total ?? 0)) return "wrong byte count";
    if (partial) {
      const fd = openSync(path, "r");
      const bytes = Buffer.alloc(8);
      try { readSync(fd, bytes, 0, 5, 0); readSync(fd, bytes, 5, 3, offset); } finally { closeSync(fd); }
      if (bytes.toString() !== "startend") return "resume corrupted bytes";
    }
  } finally { server.closeAllConnections(); server.close(); if (part) await removePart(part); }
}
