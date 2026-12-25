import assert from "node:assert/strict";
import { it } from "node:test";
import { checkUpdateLocation, selectUpdateTarget, updateFeedUrl } from "../dist/index.js";

it("selects supported desktop beta targets only", () => {
  const version = "1.0.0-beta.2";
  const source = { url: updateFeedUrl, publicKeyPem: "configured" };
  for (const platform of ["darwin", "win32", "linux"]) {
    for (const arch of ["arm64", "x64", "ia32"]) {
      const allowed = platform === "darwin" && arch !== "ia32" || platform === "win32" && arch === "x64";
      assert.deepEqual(selectUpdateTarget(source, platform, arch, version),
        allowed ? { platform, arch, version } : undefined);
    }
  }
  assert.equal(selectUpdateTarget({ ...source, publicKeyPem: "" }, "darwin", "arm64", version), undefined);
  assert.equal(selectUpdateTarget({ ...source, url: "" }, "darwin", "arm64", version), undefined);
});

it("never looks up the downloads directory on Windows", async () => {
  const target = { platform: "win32", arch: "x64", version: "1.0.0-beta.2" } as const;
  let reads = 0;
  const downloads = () => { reads++; throw Error("unavailable"); };
  const signal = new AbortController().signal;
  await checkUpdateLocation(target, process.execPath, downloads, signal);
  assert.equal(reads, 0);
  await assert.rejects(checkUpdateLocation({ ...target, platform: "darwin" }, process.execPath, downloads, signal));
  assert.equal(reads, 1);
});

it("classifies storage failures only by the native error code", async () => {
  const { updateFailureKind } = await import("../dist/index.js");
  for (const code of ["ENOSPC", "EDQUOT"]) {
    assert.equal(updateFailureKind(Object.assign(Error("private"), { code })), "disk");
    assert.equal(updateFailureKind(Error(code)), "other");
  }
  assert.equal(updateFailureKind(undefined), "other");
});

it("distinguishes certificate and release dates from malformed updates", async () => {
  const { updateFailureKind, checkReleaseTime } = await import("../dist/index.js");
  for (const code of ["CERT_HAS_EXPIRED", "CERT_NOT_YET_VALID", "ERR_CERT_DATE_INVALID"]) {
    assert.equal(updateFailureKind(Object.assign(Error("private"), { code })), "date");
  }
  const now = Date.now();
  for (const offset of [-2, 2]) {
    const notBeforeMs = now + offset * 86400000;
    assert.throws(() => checkReleaseTime({ notBeforeMs, notAfterMs: notBeforeMs + 86400000 }),
      error => updateFailureKind(error) === "date");
  }
  assert.throws(() => checkReleaseTime({ notBeforeMs: now, notAfterMs: now + 15 * 86400000 }),
    error => updateFailureKind(error) === "verification");
});
