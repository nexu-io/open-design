# Beta.3 release checks

Use the same reviewed commit for the rehearsal, publication and isolated
drivers. The public installer matrix checks clean installation and restart.
It cannot establish that an in-place update succeeded.

For a feed write call `await requirePublicChecks({ sha, runId, releaseId, tag })`
from `packaging/release/evidence.mjs` immediately before the conditional
replacement. Supply independently approved values. A missing job, skipped
step, rerun, unrelated release or failed request must abort the write. Also
require isolated upgrade evidence matching the exact uploaded bytes. Keep
the previous pointer on either failure. Never retry a write without checking
its current state and ETag.

The approved channel roots are `https://desktop-updates.open-design.ai/next/`
and `https://desktop-updates-test.open-design.ai/next/`. Keep buckets and
credentials separate. Restrict writes to the selected prefix. Revalidate JSON
with Cache-Control no-cache. Never overwrite immutable packages or create a
cached latest alias. Provisioning and all live writes remain pending approval.

## Isolated upgrades — pending approval

Use a fresh, disposable snapshot and preverified signed files. Supply the
target, mode (rehearsal or release), previous and candidate in a local JSON
record. For previous include target, release id, tag, sha, version, path and
digest. For candidate include version, path and digest. Use lowercase SHA-256.
A null previous means untested. Mac uses the verified update ZIP built from
the public DMG. Keep both source DMG and derived ZIP digests. After building
the reviewed checkout, run on each Mac architecture

```bash
PATH="$(brew --prefix openssl@3)/bin:$PATH" node packaging/rehearsal/upgrade-check.mjs "${record:?}"
```

Windows requires an installed verified baseline, adapters disconnected except
loopback and two records differing only in candidate.action (stage, verify).
After stage, wait for the application to restart before verification.

```powershell
node packaging/rehearsal/upgrade-check.mjs $stageRecord
node packaging/rehearsal/upgrade-check.mjs $verifyRecord
```

Restore the snapshot after each case. Stage alone cannot authorize a feed
write. Keep the public installation and isolated upgrade reports separately.

## Notifications — pending approval

No existing OpenTV group or robot is authorized. Require separate reviewed
destinations, group owner authorization and external message approval.
After an administrator provisions the protected next-notify environment,
the custodian can enter the approved values through the secure CLI prompts.

```bash
repo=nexu-io/open-design
for kind in RELEASE ALERT; do
  gh secret set "NEXT_${kind}_WEBHOOK" -R "$repo" --env next-notify
  gh secret set "NEXT_${kind}_SIGNING_SECRET" -R "$repo" --env next-notify
done
gh variable set NEXT_NOTIFY_ENABLED -R "$repo" --body true
```

Disable with `gh variable set NEXT_NOTIFY_ENABLED -R "$repo" --body false`.
Never replay a timeout automatically. Release checks retain their original
result whether delivery succeeds, fails or is skipped.
