import { test } from "node:test";
import assert from "node:assert/strict";
import { checkProgress, checkSave } from "./checks.mjs";
import { assertions, expected, probes } from "./expected.mjs";

test("every architecture includes three controls and three candidate saves", () => {
  const all = ["darwin-arm64", "darwin-x64"].flatMap(expected);
  assert.equal(new Set(all.map((r) => r.id)).size, all.length);
  assert.equal(all.filter((r) => /\.(before|after)\dsave\./.test(r.id)).length, 12);
});
test("reject missing, stuck and uncleared progress", () => {
  const bar = (width) => {
    const bytes = Buffer.alloc(40 * 40 * 4);
    for (let y = 30; y < 34; y++) bytes.fill(255, y * 160, y * 160 + width * 4);
    return bytes;
  };
  const check = (a, b, c) => checkProgress(bar(0), bar(a), bar(b), bar(c), 40, 40);
  check(10, 30, 0);
  for (const args of [
    [0, 0, 0],
    [10, 10, 0],
    [10, 30, 30],
  ])
    assert.throws(() => check(...args));
});
test("reject a truncated image or a discarded draft", () => {
  checkSave("<svg/>", "<svg/>", "Blue landscape");
  assert.throws(() => checkSave("<sv", "<svg/>", "Blue landscape"));
  assert.throws(() => checkSave("<svg/>", "<svg/>", ""));
});
test("each executable probe has a named user-facing assertion", () => {
  assert.deepEqual(Object.keys(assertions).sort(), Object.keys(probes).sort());
});
import { groups } from "./expected.mjs";
test("every runnable case belongs to exactly one bounded host", () => {
  assert.deepEqual(["install", ...Object.values(groups).flat()].sort(), Object.keys(probes).sort());
  assert(Object.values(groups).every((group) => group.length <= 5));
});
import { compare } from "./stability.mjs";
test("two consistent attempts are required and old failures remain visible", () => {
  const platform = "darwin-arm64";
  const row = {
    id: "native.install." + platform,
    platform,
    commit: "f".repeat(40),
    attempt: 1,
    axes: { source: "fixture" },
    status: "pass",
    evidence: "packaged",
    steps: [{ status: "pass", shot: "a.png", assertion: "verified" }],
  };
  const first = (...attempts) => compare(platform, attempts).cases.find((c) => c.id === row.id);
  assert(!first(row).consistent);
  assert(first(row, { ...row, attempt: 2 }).consistent);
  assert(!first(row, { ...row, attempt: 2, evidence: "simulated" }).consistent);
  const failure = { ...row, status: "fail", reason: "no frame" };
  const recovered = first(failure, { ...row, attempt: 2 }, { ...row, attempt: 3 });
  assert(recovered.flaky && recovered.consistent && recovered.status === "fail");
  assert.throws(() => first(row, row));
});

import { coldStarts, clicks, guestRead, validFooter, verdict } from "./explore.mjs";

test("only the real Explore comparison covers the AX crash", () => {
  const ids = expected("darwin-x64")
    .filter((r) => r.features.includes("mac-accessibility-crash"))
    .map((r) => r.id);
  assert.deepEqual(ids, ["native.exploreAX.darwin-x64"]);
  assert.equal(Object.keys(probes).filter((k) => /Menu\d$/.test(k) && probes[k] === "context").length, 6);
  assert.equal(clicks.control, 1);
  assert.equal(coldStarts.control, 7);
  assert.equal(coldStarts.candidate * clicks.candidate, 20);
});

test("a clean control invalidates a clean candidate and identifies the actual OS", () => {
  const control = Array(coldStarts.control).fill("ok");
  const candidate = Array(coldStarts.candidate).fill("ok");
  const result = () => verdict("15.7.3", { control, candidate });
  assert.equal(result().status, "invalid");
  assert.match(result().reason, /macOS 15\.7\.3/);
  control[2] = "crashed";
  assert.equal(result().status, "pass");
  candidate[3] = "crashed";
  assert.equal(result().status, "fail");
  candidate[1] = "guest Studio unavailable";
  assert.equal(result().status, "fail");
  candidate[1] = "ok";
  candidate[3] = "guest Studio unavailable";
  assert.equal(result().status, "blocked");
  candidate.pop();
  assert.equal(result().status, "blocked");
  control[1] = "host stopped during right-click";
  assert.equal(result().status, "blocked");
});

test("changed page, missing footer and visible control cannot qualify", () => {
  const valid = { container: "inline-size", offscreen: true, visibility: "auto" };
  assert(validFooter(valid, "control"));
  assert(validFooter({ ...valid, visibility: "visible" }, "candidate"));
  assert(!validFooter({ ...valid, visibility: "visible" }, "control"));
  for (const role of Object.keys(coldStarts)) {
    for (const changed of [null, { ...valid, container: "normal" }, { ...valid, offscreen: false }])
      assert(!validFooter(changed, role));
  }
});

test("guest profile allows the Studio read and static assets but denies writes and main-frame departures", () => {
  const request = { resourceType: "mainFrame", url: "https://open-design.ai/studio/", method: "GET" };
  assert(guestRead(request));
  assert(guestRead({ ...request, resourceType: "image", url: "https://r.open-design.ai/files/test" }));
  for (const method of ["POST", "PUT", "PATCH", "DELETE"])
    assert(!guestRead({ ...request, method, resourceType: "xhr" }));
  for (const url of [
    "https://open-design.ai/studio/auth/login",
    "https://example.org/",
    "file:///",
    "http://open-design.ai/studio/",
  ])
    assert(!guestRead({ ...request, url }));
});

import { readyPanel, checkDestination, panelBitmap } from "./checks.mjs";
test("Save requires matching stable AX observations in the isolated folder", () => {
  const panel = {
    directory: "after2",
    filename: "landscape",
    enabled: true,
    kind: "sheet",
    bounds: [12, 24, 600, 300],
  };
  const ready = (previous, current) => readyPanel(previous, current, "after2");
  assert(ready(panel, { ...panel }));
  assert(!ready(null, panel));
  assert(!ready(panel, null));
  for (const change of [
    { enabled: false },
    { filename: "unknown" },
    { filename: "landscape 2" },
    { directory: "Downloads" },
    { bounds: [12, 25, 600, 300] },
    { kind: "window" },
  ])
    assert(!ready(panel, { ...panel, ...change }));
  assert(!ready({ ...panel, directory: "Downloads" }, { ...panel, directory: "Downloads" }));
  assert(!ready({ ...panel, filename: "unknown" }, { ...panel, filename: "unknown" }));
});
test("match the reported file against the observed Save fields with a hidden extension", () => {
  const panel = { directory: "before2", filename: "landscape 2" };
  checkDestination(panel, "before2", "landscape 2.svg");
  checkDestination({ ...panel, filename: "landscape.svg" }, "before2", "landscape.svg");
  assert.throws(() =>
    checkDestination({ ...panel, filename: "landscape.svg" }, "before2", "landscape.svg.svg"),
  );
  assert.throws(() => checkDestination(panel, "before1", "landscape 2.svg"));
  assert.throws(() => checkDestination(panel, "before2", "landscape.svg"));
});
test("panel screenshots exclude all pixels outside recognized controls at either scale", () => {
  for (const scale of [1, 2]) {
    const width = 10 * scale,
      height = 8 * scale;
    const raw = Buffer.alloc(width * height * 4, 37);
    const masked = panelBitmap(raw, width, height, {
      bounds: [150, 120, 10, 8],
      controls: [[152, 121, 5, 2], [], [200, 200, 20, 20]],
    });
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const visible = x >= 2 * scale && x < 7 * scale && y >= scale && y < 3 * scale;
        assert.equal(masked[(y * width + x) * 4], visible ? 37 : 255);
      }
    assert.throws(() => panelBitmap(raw, width, height, { bounds: [0, 0, 10, 8], controls: [] }));
  }
});
