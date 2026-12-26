# Desktop input regression

Build the candidate with the repository's pinned Node and pnpm versions. Use a disposable graphical session. The tests deliberately replace the system clipboard. On Linux prefix the last command with `xvfb-run -a`. Use a fresh output directory per host and shard.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
node apps/desktop/tests/regression/input/run.mjs --out evidence --commit "$SHA" --shard 1/1 --seed 20261226 --cases 32
```

Supply the SHA of the built product. The runner does not fetch or check out code. It writes expected.json before launching Electron and appends results.jsonl as each case finishes. Exit 1 means one or more non-passing rows. Exit 2 means the child failed or the expected list is incomplete. Always upload both files. Merge all shards with the desktop regression report. Keep the seed and case count identical across shards. Shards are one-based. The case count controls additional generated sequences, leaving fixed regressions intact.

## What the checks establish

| Priority | Hypothesis | Observable result |
| --- | --- | --- |
| 1 | Composition, paste or attachments disappear on departure | Verify actual editable content before and after the shared close/account decision or update preparation. Test a conversation beforeunload guard separately from a page with no guard. |
| 2 | Changing settings or connecting an Agent destroys user content | Check original bytes, unrelated keys, linked targets and compensation after a CLI failure. The CLI is a local double. A replaced hard link and an altered target have different failure reasons. |
| 3 | A download changes user files, publishes an incomplete body or loses its name | Exercise the native filename dialog contract, Chromium RFC 5987 parsing, local worker responses and the existing overwrite fixture. Resume only the last three bytes of a sparse 3 GiB file. |
| 4 | Launch events open unintended destinations or trigger duplicate actions | Check raw activation decisions, coalescing during startup and cancellation or rejection of a local login. No live account is involved. |
| 5 | Copying an image or using the recovery screen fails with unusual content | Exercise real context-menu clicks, clipboard PNG output, a busy clipboard double and recovery-action hit testing. Drag coverage stops at the preload transport. |

The account and close cases exercise their common confirmLeave decision with cancel selected. Update cases run prepareRestart with a local store and a no-op commit. They never install an update. Composition uses Chromium IME events. A synthetic file drop populates the page attachment list. The plain image and file cases model the combined site without an active page guard. The conversation variants supply a beforeunload handler as a positive control, modeling the behavior when a guard is active. The presence of a guard hook in page source alone does not prove that the hook runs in a particular deployment.

Generated edit sequences use indices 0 for a textarea, 1 for contenteditable and 2 for an open shadow root. On a discrepancy the runner tries all order-preserving subsequences by increasing length and records the shortest reproducer in the first failure. Move each new minimal example into the permanent list in run.mjs. The seed and original sequence remain in the axes. A subsequent successful replay cannot erase the failure.

The 50-download case models simultaneous native save admissions and reverse-order cancellations. The separate overwrite fixture checks bytes on disk. The drag cases exercise opaque handles only. Animated image copy checks the rasterized frame. The long-name and RTL fixtures modify a local recovery page. No live Studio layout, OS drag destination, installer or signed build is exercised.
