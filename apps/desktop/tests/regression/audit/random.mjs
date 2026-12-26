import fs from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { fault, inject, json } from "./disk.mjs";

export function sequence(seed, index) {
  const bytes = createHash("sha256").update(seed + "/" + index).digest();
  const operations = ["save", "reopen", "full", "busy", "first", "restore", "occupied", "sync"];
  return Array.from({ length: 4 + bytes[0] % 4 }, (_, i) => operations[bytes[i + 1] % operations.length]);
}

// The oracle models only the user's last acknowledged value. Each replay
// opens fresh files and can fail only at the requested I/O boundary.
function replay(root, operations) {
  const home = fs.mkdtempSync(join(root, "重启 e\u0301-"));
  let expected;
  try {
    for (const [i, op] of operations.entries()) {
      const value = "版本 " + i + " 📂";
      const file = json(home);
      const rename = fs.renameSync;
      let calls = 0;
      if (op === "first") {
        file.writeIfMissing(value); expected ??= value;
      } else if (op === "restore" && expected === undefined) {
        const target = join(home, "state.json");
        const restore = () => {
          fs.writeFileSync(target, JSON.stringify({ data: "restored", minReaderVersion: 1, writerVersion: 1 }), { flag: "wx" });
          expected = "restored";
        };
        try {
          inject({
            linkSync() { throw fault("EPERM"); },
            renameSync(from, to) { if (to === target) restore(); rename(from, to); },
          }, () => file.writeIfMissing(value));
          expected ??= value;
        } catch (error) {
          if (error.code !== "EPERM" && error.code !== "EEXIST") throw error;
        }
      } else if (op !== "reopen" && op !== "restore") {
        const code = { full: "ENOSPC", occupied: "EBUSY", sync: "EIO" }[op];
        try {
          inject({
            fsyncSync(fd) {
              if (op === "sync") throw fault("EIO");
              sync(fd);
            },
            renameSync(...args) {
              if (op === "busy" && !calls++) throw fault("EACCES");
              if (code) throw fault(code);
              rename(...args);
            },
          }, () => file.write(value));
          if (code) return "false-success";
          expected = value;
        } catch (error) {
          if (!code || error.code !== code) throw error;
        }
      }
      if (json(home).read()?.data !== expected) return "wrong-content";
    }
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
}
const sync = fs.fsyncSync;

// Exhaustive by length (at most 127 nonempty subsequences), not a greedy
// prefix: return a shortest reproducer with the original failure class.
export function search(root, operations) {
  const failure = replay(root, operations);
  if (!failure) return;
  for (let n = 1; n < operations.length; n++) {
    for (let mask = 1; mask < 2 ** operations.length; mask++) {
      const sample = operations.filter((_, i) => mask & (1 << i));
      if (sample.length === n && replay(root, sample) === failure) return { failure, sample };
    }
  }
  return { failure, sample: operations };
}
