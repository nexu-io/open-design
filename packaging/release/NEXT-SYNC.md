# Desktop v2 sync (beta.3 preparation)

GitHub v1 stays live. Keep `update-feed.mjs`, the v1 parser and the existing trust anchor for bridge renewals. No desktop source, publishing workflow or credentials are configured here.

## Local verification

Use Node 26 and the locked workspace install. Run `pnpm typecheck` then
`node --test packaging/release/next-sync.test.mjs packaging/release/next-sync.integration.mjs packages/desktop-adapters/tests/feed-v2.test.ts packages/desktop-adapters/tests/update-feed.real.test.ts apps/desktop/tests/update-feed-cli.test.ts`.
The dependency-free draft job can run the transport test alone. The full sync suite runs under pnpm test and fails on missing build products. It uses in-memory stores and ephemeral test signatures.

## Contract

`feed-v2.fixture.json` freezes the unsigned test payload. Each fixture package consists of its filename in UTF-8. Sign canonical JSON in the primary generic domain. The complete envelope must fit in 16 KiB. Reject unknown fields, bad windows, unexpected names and duplicate architectures. The path under the selected root is `<version>/<filename>`. Only HTTPS on that root is allowed. Do not follow redirects.

The client must persist the returned checkpoint before using a verified feed. Pass null only on confirmed first use. Persist the private 16-byte random seed separately. The cohort input is UTF-8 product, channel and platform each followed by NUL, then the raw seed. Both Mac architectures share a bucket. Recheck online with the staged version and digest before committing. A missing admission never blocks work. Floor enforcement defaults off. An unseen higher sequence cannot protect a fresh install against replay of an older unexpired signature.

## Trusted release host (pending approval)

`--config` names a reviewed, operator-controlled ES module outside the checkout. Never load it from a candidate or plan directory. It exports public `test` and `beta` descriptors and `connect(channel)`. The two descriptors require separate bucket names, matching channel labels, prefix `next/`, and these exact public roots.

| Channel | Root |
| --- | --- |
| test | https://desktop-updates-test.open-design.ai/next/ |
| beta | https://desktop-updates.open-design.ai/next/ |

Provision distinct restricted identities outside the tool. The connector returns only the selected channel and bucket, its R2 endpoint, an isolated AWS CLI environment, the trusted Ed25519 public PEM as `publicKeyPem`, and these functions. No ambient profile, production fallback or write access to other prefixes is needed. The host is trusted to authenticate evidence, verify platform signatures and enforce approvals. The CLI cannot determine the actual scope of an externally supplied identity.

- `candidate(tag, run)` returns verified public prerelease evidence with `version`, `platforms` (apple/windows), numeric `run`, reviewed 40-character `commit`, `baseline`, `verified: true`, GitHub `jobs` including steps, and `files` keyed by exact filename (Buffers). Supply both update packages and DMGs, plus the original public SHA256SUMS covering only DMG and EXE installers in platform order. For each update-page ZIP supply verified mac-update.mjs evidence in `updates[zipFilename] = { dmg, zip }` with the source and output SHA-256 digests. Reconcile the separate update page with the public installer page before setting verified. Reserve memory for all candidate bytes and one origin readback. No ZIP is built here.
- `githubLatest()` returns the current public Latest identity. A change stops promotion.
- `sign(feed, { sha256, approval })` verifies the approval against the approved plan and returns deterministic envelope bytes as a Buffer. Use the existing signing pipeline. Credentials and private keys never belong in arguments, plan files or logs.
- Enable `floorEnabled` only after separate approval of the client task protection. The floor command is refused while disabled. To remove inherited floors without re-enabling enforcement, approve renew with --clear-floor. A pause always clears the affected floor and removes both while disabled. Default to 100 for each enabled OS and explicitly pass 0 for absent systems. Never infer percentages from blank input.

## Pending approval for every external operation

These are command templates. No host module, bucket, signing grant or approval is supplied. Resolve every variable before requesting approval. Serialize writers per channel. First run each operation with `--dry-run`, including plan and verify. Remove that flag only for the separately approved operation. A preview never creates a local plan, signs or uploads. For apply, use the SHA-256 of the exact plan.json created by plan. For other changes, use the digest from that command's preview. Reuse its millisecond timestamp with `--at` and its arguments within one hour. Never reuse another action's approval.

~~~bash
sync=(node packaging/release/next-sync.mjs)
host=(--config "$HOST_MODULE")
channel=("--channel" "$CHANNEL" "--sequence" "$SEQ")
approval=(--sha256 "$APPROVED_SHA256" --approval "$EVENT")
"${sync[@]}" plan "${host[@]}" --channel "$CHANNEL" --tag "$TAG" --candidate-run "$RUN" --baseline "$BASELINE" --mac "$MAC" --windows "$WIN" --out "$PLAN" --at "$AT" --dry-run
"${sync[@]}" apply "${host[@]}" --plan "$PLAN" "${approval[@]}" --dry-run
"${sync[@]}" promote "${host[@]}" "${channel[@]}" --tag "$TAG" --mac "$MAC" --windows "$WIN" --at "$AT" "${approval[@]}" --dry-run
"${sync[@]}" floor "${host[@]}" "${channel[@]}" --min-version "$MIN_OR_CLEAR" --at "$AT" "${approval[@]}" --dry-run
"${sync[@]}" renew "${host[@]}" "${channel[@]}" --hours 336 --at "$AT" "${approval[@]}" --dry-run
"${sync[@]}" pause "${host[@]}" "${channel[@]}" --os "$OS" --bad-version "$BAD" --at "$AT" "${approval[@]}" --dry-run
"${sync[@]}" rollback "${host[@]}" "${channel[@]}" --from-version "$FULL" --rollback-to "$GOOD" --at "$AT" "${approval[@]}" --dry-run
"${sync[@]}" verify "${host[@]}" --channel "$CHANNEL" --sequence "$NEW_SEQ" --dry-run
~~~

Bootstrap with baseline `none` and a full release. Require each expansion to be approved. The immutable version directory holds the signed candidate snapshot, packages, checksum list and a signed full snapshot on promotion. No cached hand-install aliases are written. The prerelease page serves manual downloads.

## Recovery after an interrupted write

After package verification, the tool conditionally writes and reads back rollout.json before it creates either signed version snapshot. For each missing snapshot the journal retains the approved digests for that path and operation across takeovers. An earlier conditional PUT can still win. If it does, retry the current approved invocation within its window or reapprove the same operation as described below. The tool verifies the winning signature, payload, digest and public bytes before pinning that single digest with a conditional journal write. If a PUT response is lost, leave both the journal and the version directory intact. This also applies to the first release, when the live feed may still be absent.

On failure freeze expansion. Verify the intended new sequence first. If the feed switched, confirm public bytes and investigate any Latest change. If the previous sequence remains, repeat only the identical approved invocation within its window. An interrupted journal binds the previous ETags, approved digest and intended feed. Never delete the journal or overwrite a versioned object. For an expired approval or a changed GitHub Latest, preview the same request with --recover and a fresh --at. Obtain a new approval for the new digest. For apply, repeat plan with --recover and a fresh output directory, then approve that plan. Use the same tag, candidate run, baseline and both percentages. After preview, create the recovery plan without --dry-run, obtain approval for its new digest, then preview and run apply with --plan "$NEW_PLAN" and that digest. Verify the resulting sequence. During recovery, existing snapshots must match their journal digests, pass signature and public readback checks, and describe the newly approved payload apart from sequence and validity times. Only absent snapshots may be created. A mismatch or an older orphan without an interrupted journal requires investigation. Do not overwrite existing bytes or bypass the approval check. Example previews pending separate approval follow.

~~~bash
"${sync[@]}" renew "${host[@]}" "${channel[@]}" --hours 336 --clear-floor --at "$AT" --dry-run
"${sync[@]}" renew "${host[@]}" "${channel[@]}" --hours 336 --recover --at "$AT" --dry-run
"${sync[@]}" plan "${host[@]}" --channel "$CHANNEL" --tag "$TAG" --candidate-run "$RUN" --baseline "$BASELINE" --mac "$MAC" --windows "$WIN" --out "$NEW_PLAN" --recover --at "$AT" --dry-run
~~~

An emergency pause approves the system and bad version in the selected channel and approval window. The supplied sequence is an observation only. The first conditional write stops the live feed. If a promotion wins the race, the tool re-reads and authenticates the latest state for up to four total attempts under the same approval. It then fences historical and journal writes. If the public feed fails readback after a pause or rollout, the command exits with status 1. The origin retains the new feed. Users may still receive the previous policy. Freeze promotions and verify the new sequence publicly before resuming. A stale historical latest.json during pause remains a warning. Inspect cleanup warnings and retry the approved pause if needed.

For a bad release pause first. Check bridge exposure separately and obtain approval for any v1 withdrawal. Rollback restores only paused platforms from a signed full snapshot and keeps revocations. Mixed versions preserve the previous uniform baseline. Already upgraded clients reject downgrades. Publish a higher repair for them.

Before bridging, revert the sync commit to remove this tool while preserving v1 and the policy library. The policy commit can then be reverted independently of v1. Sync consumes the policy contract and cannot run without it. After bridging, retain a working renewal, pause and forward-repair path before removing either component.
