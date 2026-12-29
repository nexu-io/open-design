---
name: od-pre-pr-review
description: Review an OpenDesign change before opening a pull request. Run local gates, fix findings, check the diff for issues the gates cannot detect, and draft an English PR body with verification evidence.
metadata:
  generated-by: od-harness
---

# Pre-PR review

From the repository root, use the root `AGENTS.md` routing table to read the instructions for every affected directory. Review the whole change against the PR base, including your local edits. Run the installed harness and Oxlint binaries with `pnpm exec` in pnpm repositories or `npx --no-install` in npm repositories.

## Run the local gates

If your installed harness version supports `od-harness verify`, run `od-harness verify --quick` after edits for fast feedback. Before opening the PR, run `od-harness verify --json` in default mode to get the full findings and run the configured affected tests. Use `--base <ref>` when the configured base differs from the PR target. Replace `<ref>` with the actual local ref or commit for that target.

Until `od-harness verify` is available in your installed version, run `oxlint --deny-warnings`, `od-harness size`, and `od-harness ratchet --base <ref>` for the enabled gates. Use the same base for `od-harness clones --base <ref>` and `od-harness unused --base <ref>` where enabled. Run the repository's configured typecheck, affected tests, and other checks required for the change.

For each failure, identify the reported rule and location, follow the fix and docs, then rerun the failed check. If the underlying issue warrants an exemption, use the documented mechanism and get code owner review for gate configuration changes. Fix new violations in code and keep inline disables and new debt out of the diff.

- **A file or directory with lint suppressions moved.** Run `git mv <from> <to>`, or stage both paths with `git add -- <from> <to>` if already moved. Fix the imports, then run `od-harness baseline move <from> <to>` before committing. Use the actual old and new paths relative to the root. If the rename is already committed, pass `--base <ref>` to compare against a ref before the rename. Include the migrated entries with the rename. If Git cannot pair the files, treat the old one as deleted and fix the new file's violations.
- **Existing lint violations were removed.** Run `oxlint --prune-suppressions` with the repository's lint configuration to shrink the existing lint baseline.
- **A frozen file shrank or was deleted.** Size uses the new count once the change lands. For deleted files in the lint baseline, run `oxlint --prune-suppressions`.
- **A file exceeds its size budget.** Split it by responsibility or move code into an existing module, then rerun `od-harness size`.
- **New duplicated code.** Find an existing implementation or extract a shared function and use it at both call sites. For a legitimate generated or vendored path, use the owner-reviewed `clones.ignore` setting.
- **Unused file, export, or dependency.** Remove it or connect it to its real caller. For a real entry point the tool cannot see, declare it in the owner-reviewed Knip configuration.

Rerun the full local review checks once the findings are resolved. Record checks that could not run and their blockers. CI decides whether the change can merge.

## Review what the gates cannot tell you

- Check the repository's capability index when one is available. Search for existing implementations and reuse them where they fit.
- Check that each change belongs in the owning package or directory and uses its public interfaces and registries.
- Trace user-visible values to their source. Keep fixtures in tests and show appropriate loading, empty, and error states for real data.
- Check that callers handle or surface failures. Check that changed user-facing copy uses i18n keys present in every supported locale.

### Rule intent

After the full `verify` run (or the equivalent local gates), read the [rule intent reference](/.agents/skills/od-pre-pr-review/references/rule-intents.md) from the repository root. Check each intent against added lines in the diff from the PR base, including local edits. Use surrounding code to confirm the file's responsibility, the behavior, and any legitimate exception.

For changed handlers, tests or thresholds, use the [contract review](/.agents/skills/od-pre-pr-review/references/contract-review.md) to check caller guarantees. Stop uses both references.

For each finding, record the rule, added `path:line`, and one sentence explaining the behavior and why it violates the intent. Omit findings without enough evidence. List the findings as advisory under **Unresolved findings** in the local review summary and PR body. Continue the PR workflow with advisories open. Leave decisions on the findings and any gate configuration changes to human reviewers.

### Comments

Default: no comment. Before you finish, read every comment your change adds; keep one only if it says why and the code cannot.

- Keep, in one line: an external constraint, an upstream bug (with link), an invariant, a non-obvious order or tolerance.
- Delete: comments that restate the next line, number the steps or label sections; JSDoc that only repeats the name and types.
- Delete: change history ("used to …", "split out of X to stay under the size cap"). It belongs in the commit message.
- Delete: TODO without an issue link, and commented-out code (`od/no-commented-out-code` fails on it).
- Exemption markers stay one line: `// fail-open: <reason>`.

## Draft the PR body

Use the repository's PR template and write in English. Summarize the behavior and scope, the checks run and their results, any unresolved findings, and the change in file-size budget or frozen lint counts. Explain any frozen entries that moved and confirm that the move preserved their limits. Include the **Feature intake** section where applicable. Get authorization before pushing, opening the PR, or merging.
