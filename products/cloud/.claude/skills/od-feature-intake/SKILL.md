---
name: od-feature-intake
description: Prepare a user-visible feature or changes to entry points, routes, navigation, tracking events, or environment variables in an OpenDesign repository. Use before editing and record the decisions in the PR's Feature intake section.
metadata:
  generated-by: od-harness
---

# Feature intake

Read the root `AGENTS.md` and use its routing table to find the instructions for each affected directory. Locate registries through those instructions and existing entries in the repository. Read the applicable instructions and trace a similar feature before adding a new entry.

1. Find the approved design and record its link. If the approval, scope, or ownership is unclear, resolve it before implementing the affected part.
2. Identify the feature's rollout tier and source repository using the project's rollout plan. Confirm which product or shared package owns the behavior and reuse its existing implementation where possible.
3. Register any rollout flag in the feature-flag registry with an owner, an expiry date, and a default of off. Read it through the existing flag API. Declare any new environment variable in the env registry with its type, default, and description, then use the typed accessor.
4. Add or update entry points, routes, and navigation through the owning registries. Keep product-specific behavior behind the registered product or capability interface.
5. Add i18n keys and translations for every supported locale. Use the existing translation API for user-visible copy and run the repository's configured i18n check if it has one.
6. Review added or changed tracking events and payloads with the tracking owner. Reuse the existing event definitions and record the owner's decision.
7. Add an English **Feature intake** section to the PR draft. Include the design link, rollout tier and source repository, the flag's owner, expiry and default, the route and navigation entries, locale coverage, and the tracking decision. State which items do not apply and flag unresolved decisions.

## Check each change locally

After editing a source file, run `oxlint --deny-warnings <file>` from the repository root and use the diagnostic's fix and docs to correct the file. Replace `<file>` with the affected path. Use `pnpm exec` in pnpm repositories or `npx --no-install` in npm repositories to run the installed binaries. Rerun the check after the correction.

If your installed harness version supports `od-harness verify`, run `od-harness verify --quick` after a group of edits. Run the affected tests through the repository's configured test command. Before opening a PR, use `od-pre-pr-review` to finish the checks and record the results.
