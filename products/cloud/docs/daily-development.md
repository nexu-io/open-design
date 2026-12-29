# Daily development in nexu-io/opengame

The repository default stays on `main`. Ordinary work goes to the open `daily/YYMMDD` branch. All times use Asia/Shanghai. The acceptance date starts at 20:00 on the preceding evening and ends at 18:00. For example, December 15 at 20:00 through December 16 before 18:00 uses `daily/261216`.

## Rollout

- During the pilot, use the daily commands for work assigned to the lane. Existing main PRs continue under the normal QA and code owner rules. A PR targeting a daily branch or promoting a daily branch to main always runs the history check.
- After QA verifies creation, deployment, freeze and recovery, a repository administrator can set the Actions variable `OPENGAME_DAILY_ROUTING` to `enforce`. Then ordinary PRs must use the open lane. Refresh pending PRs and check the latest CI results before merging. Changing the variable alone does not rerun past checks.
- If the scheduler becomes unavailable, QA can keep opening and freezing lanes manually. An administrator can restore the pilot behavior by removing the variable and running fresh checks. Keep the branch rules in place.

## Start a change

Use the pinned Node version, a clean Git checkout, authenticated GitHub CLI (`gh`) with repository read access and Odcrew (`odc`) for submitting PRs. Keep the official repository as `origin`, or as `upstream` for a fork. Update your checkout to a revision containing these commands first.

```sh
npm run daily:start -- feature/OPEND-123
```

This fetches the protected daily branch and main, creates a new local branch at the daily tip and records the starting commit and GitHub CLI merge base in local Git configuration. No push occurs. A missing, closed or unprotected lane stops the operation. Ask QA to check the lane if it is unavailable during intake.

Commit only your work and run the relevant tests. Review the diff before submission. Use a unique branch name. The example below submits the current branch and supplies your English PR description, including validation results.

```sh
npm run daily:pr -- --body-file ../pr.md
```

Without a body file, `npm run daily:pr` uses commit subjects and explicitly marks validation as unreported. Both forms publish the branch and open a PR through Odcrew. The web UI may still suggest main. Select the correct target explicitly there. For a fork, push to your own fork and manually open the PR to the official daily branch. The fork retains its existing CI and SDK restrictions.

## Continue unfinished work

On the old feature branch with a clean tree, run the following after the next lane opens.

```sh
npm run daily:migrate
```

The command creates a branch with a date suffix. An optional argument supplies a different new name. It replays linear commits after the recorded starting point and keeps the original branch and PR intact. It stops for unknown origins, mixed author email, merge commits, previously merged branches or detected duplicate patches. Author email is a convenience check. Review the diff for copied changes, squash merges and work by others. If a conflict occurs, resolve it and use `git cherry-pick --continue`, or use `git cherry-pick --abort` and switch back to the original branch. The new branch is never pushed by migration.

For an older branch without local metadata, use `daily:start` and cherry-pick only verified feature commits. Compare the new diff with the original PR, especially after synchronizing main. Changing a PR target alone can include unrelated commits.

## Merge and release

- The required `standalone` check depends on the source policy job. For daily PRs it checks the date, protection rules, original main baseline and commit ancestry. Parallel features can branch at different points during the day. A newer main history, an unrelated daily squash or a merge commit in the proposed change fails the check. Branch names alone cannot establish where identical commits were checked out. Rewritten or manually copied changes still require review.
- Only the existing QA team can merge using the repository rules. Check the tested revision, required approvals and unresolved threads. The build watcher updates the dedicated test lane after eligible merges. This change does not deploy anything.
- From 18:00 to 20:00, freeze intake with the existing ruleset and open a PR from the frozen same-repository branch to main. CI verifies the exact revision, associates every lane squash with one merged PR and lists the PRs and merge diff statistics in the job summary. QA must independently confirm acceptance on the deployed revision and check any main-only changes before merging. A successful check alone does not certify product acceptance. Release and production deployment remain manual.
- For a genuine incident, branch from current main under `hotfix/<ticket>` in the same repository. Explain the emergency and validation. QA confirms urgency before merging under the normal protections. Keep ongoing changes compatible with the fix and reconcile before release.
- Checks evaluate time when they run. A successful check does not expire at the cutoff. The operator must apply the freeze rule at 18:00 and open only the new lane at 20:00. Until the server scheduler is approved these are manual steps. Never unfreeze an old lane to finish a feature.
- Cut a new lane from main after the workflow lands. Earlier branches retain their previous workflow until explicitly updated.
