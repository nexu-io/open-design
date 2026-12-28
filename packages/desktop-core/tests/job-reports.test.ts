import assert from "node:assert/strict";
import { it } from "node:test";
import { jobProofReady, reduceJobProof } from "../dist/index.js";

function sample(state, updatedAt, order) {
  return [{ requestId: String(order), order, at: order * 10 }, { state, updatedAt, active: state === null }];
}

it("orders every pair of versioned results by server revision across request and read permutations", () => {
  for (const latest of ["SUCCEEDED", "FAILED", null]) {
    for (const stale of ["SUCCEEDED", "FAILED", null]) {
      for (const order of [1, 2]) {
        const fresh = sample(latest, 3, order), old = sample(stale, 2, 3 - order);
        for (const [first, second] of [[old, fresh], [fresh, old]]) {
          const proof = reduceJobProof(reduceJobProof(undefined, ...first), ...second);
          assert.deepEqual(proof, reduceJobProof(undefined, ...fresh));
          assert.equal(jobProofReady(proof, new Set()), latest !== null);
        }
      }
    }
  }
});

it("uses request order without borrowing missing revisions and defers conflicting terminals at one revision", () => {
  for (const states of [["FAILED", "SUCCEEDED"], ["SUCCEEDED", "FAILED"]]) {
    for (const [a, b] of [[3, 3], [3, undefined], [undefined, 3], [undefined, undefined]]) {
      const earlier = sample(states[0], a, 1), later = sample(states[1], b, 2);
      for (const [first, second] of [[earlier, later], [later, earlier]]) {
        const proof = reduceJobProof(reduceJobProof(undefined, ...first), ...second);
        assert.equal(proof.order, 2);
        assert.equal(proof.updatedAt, b);
        if (a === 3 && b === 3) {
          assert.equal(jobProofReady(proof, new Set()), false);
          assert.equal(reduceJobProof(proof, ...sample(states[0], 2, 3)), proof);
          const resolved = reduceJobProof(proof, ...sample(states[1], 3, 3));
          assert.equal(jobProofReady(resolved, new Set()), true);
          assert.equal(resolved.state, states[1]);
        } else assert.equal(proof.state, states[1]);
      }
    }
  }
});
