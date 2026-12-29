import assert from "node:assert/strict";
import { test } from "node:test";
import { workspaceLegacyProps } from "./workspaceLegacyProps.ts";

test("the frozen workspace callbacks dispatch to distinct product actions", (t) => {
  const actions = { project: t.mock.fn(), editor: t.mock.fn(), workspace: t.mock.fn() };
  const callbacks = workspaceLegacyProps(actions);
  callbacks.onOpenMotionProject("project-id");
  callbacks.onOpenMotionEditor();
  callbacks.onOpenGameStudio("game-id");
  assert.deepEqual(actions.project.mock.calls.map((call) => call.arguments), [["project-id"]]);
  assert.deepEqual(actions.editor.mock.calls.map((call) => call.arguments), [[]]);
  assert.deepEqual(actions.workspace.mock.calls.map((call) => call.arguments), [["game-id"]]);
});
