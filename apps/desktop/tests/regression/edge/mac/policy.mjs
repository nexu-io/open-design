import { canUpdateInPlace } from "@open-design/desktop-core";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

// Start from an admissible installation, then inject independent disqualifying facts.
export function policy(seed, count = 100000) {
  const digest = createHash("sha256").update(seed).digest();
  let state = digest.readUInt32LE() || 1;
  const next = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
  const faults = [
    { translocated: true }, { inDownloads: true }, { foreignHome: true }, { local: false },
    { readOnly: true }, { diskImage: true }, { sameVolume: false }, { writable: false },
    { user: undefined }, { bundleOwner: 0n }, { parentOwner: 1n },
  ];
  let accepted = 0;
  for (let i = 0; i < count; i++) {
    const user = BigInt(next() + 501);
    const systemApplications = Boolean(next() & 1);
    const facts = { user, bundleOwner: user, parentOwner: systemApplications && next() % 2 ? 0n : user,
      systemApplications, translocated: false, inDownloads: false, foreignHome: false, local: true, readOnly: false,
      diskImage: false, sameVolume: true, writable: true };
    const n = next() % 5;
    for (let j = 0; j < n; j++) Object.assign(facts, faults[next() % faults.length]);
    const result = canUpdateInPlace(facts);
    assert.equal(result, !n, "Location policy sample " + i);
    if (result) accepted++;
  }
  return { seed, count, accepted, rejected: count - accepted };
}
