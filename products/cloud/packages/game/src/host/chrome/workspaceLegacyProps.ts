// Frozen SuperAgentWorkspace callback names belong to the existing Studio API.
import type { ComponentProps } from "react";
import type { SuperAgentWorkspace } from "../../../../../studio/src/super-agent/SuperAgentWorkspace";
import legacy from "./workspaceLegacyProps.json" with { type: "json" };

type Props = ComponentProps<typeof SuperAgentWorkspace>;
type Actions = {
  [Action in keyof typeof legacy]: Props[keyof (typeof legacy)[Action] & keyof Props];
};

function bind<K extends keyof Props>(slot: Record<K, boolean>, action: Props[K]) {
  const names = Object.keys(slot);
  if (names.length !== 1) throw new Error("Expected a single workspace callback");
  return { [names[0]]: action } as Pick<Props, K>;
}

export function workspaceLegacyProps(actions: Actions) {
  return {
    ...bind(legacy.project, actions.project),
    ...bind(legacy.editor, actions.editor),
    ...bind(legacy.workspace, actions.workspace),
  };
}
