import { randomBytes } from "node:crypto";
import {
  closeSync, constants, copyFileSync, fstatSync, fsyncSync, linkSync, lstatSync,
  openSync, readFileSync, renameSync, unlinkSync, writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { assertNoSymlinkPath } from "../os-security/handle-guard.js";
import { sleepSyncMs } from "./file-lock.js";
import { directoryId, fileId } from "./staging.js";

type Publication =
  | { kind: "create" }
  | { kind: "export"; verify: (bytes: Buffer) => void }
  | { kind: "replace"; check: () => void; attempts: number };

// Only a version-checked replacement may rename over an existing path.
// An export can use an exclusive copy. Startup JSON must appear complete.
export function publishFile(target: string, data: string | Buffer, intent: Publication): void {
  const parent = dirname(target);
  assertNoSymlinkPath(parent);
  const owner = directoryId(lstatSync(parent, { bigint: true }));
  const temp = join(parent, ".od-" + randomBytes(16).toString("hex") + ".tmp");
  let id: string | undefined;
  function checkTemp(): void {
    assertNoSymlinkPath(parent);
    if (directoryId(lstatSync(parent, { bigint: true })) !== owner ||
        fileId(lstatSync(temp, { bigint: true })) !== id) throw Error("Temporary file changed");
  }

  const fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
  try {
    try {
      id = fileId(fstatSync(fd, { bigint: true }));
      writeFileSync(fd, data);
      fsyncSync(fd);
    } finally { closeSync(fd); }

    if (intent.kind === "replace") {
      for (let attempt = 1; ; attempt++) {
        try {
          intent.check();
          checkTemp();
          renameSync(temp, target);
          id = undefined;
          return;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (attempt >= intent.attempts || !code || !["EPERM", "EBUSY", "EACCES"].includes(code)) throw error;
          sleepSyncMs(Math.min(250, 25 * attempt));
        }
      }
    }
    if (intent.kind === "export") {
      checkTemp();
      intent.verify(readFileSync(temp));
    }
    checkTemp();
    try { linkSync(temp, target); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (intent.kind !== "export" || !code || !["EPERM", "ENOSYS", "EXDEV", "ENOTSUP"].includes(code)) throw error;
      checkTemp();
      copyFileSync(temp, target, constants.COPYFILE_EXCL);
    }
  } finally {
    if (id) {
      try { checkTemp(); unlinkSync(temp); }
      catch { console.warn("Temporary file cleanup deferred"); }
    }
  }
}
