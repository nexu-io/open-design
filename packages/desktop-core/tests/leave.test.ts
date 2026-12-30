import assert from "node:assert/strict";
import { it } from "node:test";
import { draftAnswer, unchangedDraft } from "@open-design/desktop-core";

const at = (state: "saved" | "saving" | "unsaved" | "unknown", revision = 1, localOnly?: true) => ({ state, revision, localOnly });

it("treats only a finished save as saved, and a local copy only for the same account", () => {
  assert.equal(draftAnswer(null, false), "unknown");
  assert.equal(draftAnswer(at("unknown"), false), "unknown");
  assert.equal(draftAnswer(at("saving"), false), "unsaved");
  assert.equal(draftAnswer(at("unsaved"), false), "unsaved");
  for (const switching of [false, true]) assert.equal(draftAnswer(at("saved"), switching), "saved");
  assert.equal(draftAnswer(at("saved", 1, true), false), "saved");
  assert.equal(draftAnswer(at("saved", 1, true), true), "unsaved");
});

it("rejects an answer after an edit, a lost save or a lost page", () => {
  assert.ok(unchangedDraft(at("saved"), at("saved")));
  assert.ok(!unchangedDraft(at("saved"), at("saved", 2)));
  assert.ok(!unchangedDraft(at("saved"), at("saving")));
  assert.ok(!unchangedDraft(at("saved"), null));
  assert.ok(!unchangedDraft(at("saved"), at("saved", 1, true)));
  assert.ok(unchangedDraft(at("saved", 1, true), at("saved")));
  // Consent to discard survives a save that finishes, not a new edit.
  assert.ok(unchangedDraft(at("unsaved"), at("saved")));
  assert.ok(!unchangedDraft(at("unsaved"), at("unsaved", 2)));
  // Without an answer the shell's own page check decides.
  assert.ok(unchangedDraft(null, at("saved")));
  assert.ok(unchangedDraft(at("unknown"), null));
});
