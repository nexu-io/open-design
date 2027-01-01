---
name: odui-apply
description: Apply an existing Open Design UI component in OpenMotion Studio. Use when wiring a shared control into a Studio feature, replacing a native button or range input, or reviewing whether a call site reuses the component library.
---

# Apply an Open Design UI component

Read the repository [instructions](../../../AGENTS.md) and the installed `open-design-ui` registry (`node_modules/open-design-ui/registry.json`, live catalogue at <https://ui.open-design.ai>) before editing. The registry is the source of truth for each component package import, export name, and adoption mode.

1. Inspect the target call site and record its behavior, accessible name, layout and visual states.
2. Use the package entry point from `open-design-ui/registry.json`, such as `open-design-ui/button`, `open-design-ui/icon-button`, `open-design-ui/slider`, or `open-design-ui/icons`. Keep product state and handlers in the feature and preserve layout classes that remain necessary.
3. Preserve native button `type`, handler, disabled behavior and label. For Slider, preserve its accessible label, range, step and controlled value. Use `onPreview` for temporary feedback and `onCommit` for persisted values when that matches the feature.
4. If the change removes a native JSX button or range input tracked by `scripts/studio-native-controls.json`, lower only the matching count for that file and remove a zero-count entry.
5. Run `npm run design:check`, `npm run design:lint` (or `npm --prefix <package> run lint:ui` for standalone packages such as `packages/opentv-studio` and `packages/workflow-apps-web`), and the affected Studio checks. Exercise the real consumer with keyboard input and both themes when the change affects interaction or appearance.

Report the component and call site changed, the behavior exercised and any verification still pending.
