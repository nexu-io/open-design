---
name: odui-check
description: Audit Open Design UI usage and component contributions before review. Use when checking design tokens, component boundaries, native controls, registry adoption, theme parity or a component PR.
---

# Check Open Design UI compliance

This Skill is read-only unless a failing check is being fixed. Read [AGENTS.md](../../../AGENTS.md), `node_modules/open-design-ui/registry.json` and the affected source files.

1. Run `npm run design:check` and `npm run design:lint` (plus `npm --prefix <package> run lint:ui` for standalone packages such as `packages/opentv-studio` and `packages/workflow-apps-web`). Together they check token freshness, theme parity, contrast, import boundaries, native-control baselines, registry adoption, and diff-scoped ESLint/Stylelint rules.
2. For component usage or styling changes also run `npm run typecheck:studio`, `npm run build:studio` and the focused tests. Use `npm run check` for the repository gate when the change touches shared rules or configuration.
3. Inspect affected Studio routes in both themes (and the live catalogue at <https://ui.open-design.ai> when comparing component states). Check focus, disabled/loading, keyboard behavior, accessible names, narrow widths and console errors. A green static check does not replace browser inspection.
4. Confirm every item in `open-design-ui/registry.json` has a real Studio consumer and matches this repository's native-control enforcement rules (`adoption.mode === "enforced"` vs `"opt-in"`).
5. Report each finding with the file, the violated rule, the smallest repair and the exact check that remains.

Do not lower a baseline to hide an un-migrated control. Do not mark a component enforced before a real consumer has been verified.
