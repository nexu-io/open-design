import { net, dialog } from "electron";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import { checkForUpdate, drainUpdates } from "../../../dist/updater.js";
import { source } from "../../../dist/update-source.js";

export async function update(windows, runtime, fault) {
  let requests = 0, installs = 0, notices = 0;
  const received = Promise.withResolvers();
  const server = createServer((req, res) => {
    requests++;
    received.resolve();
    if (fault === "stall") return;
    res.writeHead(fault === "server" ? 503 : 200);
    res.end(fault === "oversize" ? Buffer.alloc(8 * 1024 * 1024, 65) : "{broken");
  });
  const send = net.request.bind(net);
  const show = dialog.showMessageBox;
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    net.request = options => send({ ...options, url: "http://127.0.0.1:" + server.address().port + "/" });
    dialog.showMessageBox = async () => { notices++; return { response: 0 }; };
    const target = { platform: process.platform === "win32" ? "win32" : "darwin", arch: process.arch, version: "1.0.0-beta.4" };
    const unexpected = async () => { installs++; throw Error("invalid update accepted"); };
    const jobs = [...windows, windows[0]].map(w => checkForUpdate(w, runtime, unexpected, source, target, unexpected, true, unexpected));
    if (fault === "stall") {
      await received.promise;
      await drainUpdates();
    }
    await Promise.all(jobs);
    assert.equal(requests, 1, "one request across concurrent checks");
    assert.equal(installs, 0);
    assert.ok(notices >= jobs.length - Number(fault === "stall"));
  } finally {
    net.request = send;
    dialog.showMessageBox = show;
    server.closeAllConnections();
    server.close();
  }
}
