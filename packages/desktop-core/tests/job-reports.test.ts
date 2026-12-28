import assert from "node:assert/strict";
import { it } from "node:test";
import { jobProofReady, reduceJobProof } from "../dist/index.js";

function sample(state, updatedAt, at) {
  return [{ requestId: String(at), at }, { state, updatedAt }];
}

const states = ["SUCCEEDED", "FAILED", null];

it("prefers the latest revision across request and read permutations", () => {
  for (const latest of states) for (const stale of states) for (const at of [1, 2]) {
    const fresh = sample(latest, 3, at), old = sample(stale, 2, 3 - at);
    for (const [first, second] of [[old, fresh], [fresh, old]]) {
      const proof = reduceJobProof(reduceJobProof(undefined, ...first), ...second);
      assert.deepEqual(proof, reduceJobProof(undefined, ...fresh));
      assert.equal(jobProofReady(proof), latest !== null);
    }
  }
});

it("prefers a terminal to progress and holds contradictions until a higher revision", () => {
  for (const state of ["SUCCEEDED", "FAILED"]) {
    const terminal = sample(state, 3, 1), progress = sample(null, 3, 2);
    for (const [first, second] of [[terminal, progress], [progress, terminal]]) {
      const proof = reduceJobProof(reduceJobProof(undefined, ...first), ...second);
      assert.equal(proof.state, state);
      const other = state === "SUCCEEDED" ? "FAILED" : "SUCCEEDED";
      const conflict = reduceJobProof(proof, ...sample(other, 3, 3));
      assert.equal(jobProofReady(conflict), false);
      for (const retry of states) for (const revision of [2, 3])
        assert.equal(reduceJobProof(conflict, ...sample(retry, revision, 4)), conflict);
      assert.equal(reduceJobProof(conflict, ...sample(state, 4, 5)).state, state);
    }
  }
});
