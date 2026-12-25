# Desktop incident response

Freeze publication, feed replacement and expansion immediately for a single
case of data loss, security failure, account crossover or failed launch after
upgrade. Also freeze on missing or extra files, bad signatures, mismatched
digests, missing proof or incomplete public checks. Preserve the run, UTC
times, affected targets and last known good bytes. Assign one incident lead.

* Certum busy or rejected login — inspect the signing queue with its owner.
  Avoid repeated logins. For notarization rejection keep the submission ID
  and sanitized reason. Stop if recipient validity or identity is uncertain.
* Publication timeout — check the draft ID, tag, attachments and Latest before
  any retry. Treat published bytes as public even if the job failed.
* Sync or read-back failure — stop the next write. Compare approved and
  observed digests at both origins. Escalate unavailable origins and expired
  metadata. Preserve evidence before changing public visibility.

For consenting sessions use rolling 24-hour windows grouped by channel, OS
and architecture. Alert after two consecutive hours below a threshold with
at least 200 observations for that metric in each window.

| Metric | Minimum | Failing fixture out of 200 |
| --- | ---: | ---: |
| Startup | 99% | 197 |
| Crash-free sessions | 99.5% | 198 |
| Download | 98% | 195 |
| Installation / upgrade | 99% | 197 |

Missing data stays unknown. Session counts cannot establish device coverage.
Require explicit approval at every 10/25/50/100% step. Never expand automatically.

## Pause and recover

All external commands are pending owner and company approval. Freeze writes
first. For an enabled GitHub v1 feed, record the old signed file and expiry,
then on the approved host with Bash strict mode and reviewed target run

```bash
repo=nexu-io/open-design
gh release delete-asset desktop-next-updates "${target:?}.json" -R "$repo" --yes
test "$(curl -sS -o /dev/null -w '%{http_code}' "https://github.com/$repo/releases/download/desktop-next-updates/$target.json")" = 404
```

Pause v2 separately using the approved feed tool and verify anonymously.
Never assume removing one origin pauses the other. Cached or staged bytes
may still apply. For a broken bridge exercise both populations separately,
including users already on v2. Preserve renewal capability. For separately
approved withdrawal check mutability and release text per [README](README.md)
before running

```bash
printf '%s' '{"draft":true,"prerelease":true,"make_latest":"false"}' |
  gh api --method PATCH "repos/$repo/releases/${draft:?}" --input - --silent
```

Recheck visibility and Latest. Tags and permanent proofs remain. Restore only
still-valid reviewed metadata with a passing public check and immediate feed
verification. For upgraded users ship a higher fixed version. Preserve data,
block older readers of newer data and never repoint a tag. Repeat acceptance
on the affected snapshots and complete the [review](../../docs/postmortems/TEMPLATE.md).
