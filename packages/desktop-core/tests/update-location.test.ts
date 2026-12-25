import assert from "node:assert/strict";
import { it } from "node:test";
import { canUpdateInPlace } from "../dist/index.js";

it("admits owned writable local volumes and checks the bundle owner independently", () => {
  const own = {
    translocated: false, inDownloads: false, foreignHome: false, local: true, readOnly: false, diskImage: false,
    sameVolume: true, writable: true, systemApplications: false, user: 501n, parentOwner: 501n, bundleOwner: 501n,
  };
  assert.ok(canUpdateInPlace(own));
  const applications = { ...own, parentOwner: 0n, systemApplications: true };
  assert.ok(canUpdateInPlace(applications));
  assert.equal(canUpdateInPlace({ ...applications, bundleOwner: 0n }), false);
  for (const fact of [
    { user: undefined }, { parentOwner: 502n }, { bundleOwner: 502n }, { readOnly: true }, { diskImage: true },
    { local: false }, { translocated: true }, { inDownloads: true }, { foreignHome: true },
    { writable: false }, { sameVolume: false },
  ]) assert.equal(canUpdateInPlace({ ...own, ...fact }), false);
});
