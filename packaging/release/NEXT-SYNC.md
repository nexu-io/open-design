# Desktop v2 operations

Keep GitHub v1 live for the bridge. Preserve the original key pin, parser and `update-feed.mjs` renewal path. Never serve a partial or paused candidate through the bridge.

## Protected workflow

`next-updates.yml` handles GitHub deployment requests with task `next-sync`. This works from the reviewed release ref without installing a dispatcher on the default branch. There is no push trigger. Before use, the release owner must arrange for the reviewed workflow and host to be present on the selected branch. Moving either branch independently triggers its existing release or signing workflow. Do not move branches as part of this procedure.

| Channel | Required branch | Required environment |
| --- | --- | --- |
| test | next-beta-rehearsal | next-updates-test |
| beta | next-beta-publish | next-updates |

Require protected branches, scoped identities and independent environment reviewers. The selected environment provides `R2_ENDPOINT`, `R2_BUCKET`, `PUBLIC_ROOT` and two secrets `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`. GitHub variables are visible in runner metadata. Use only public-safe variable values. The host checks the actual bucket against its channel fingerprint and accepts only the fixed public origin or full root. The plan uses a fingerprint for the storage identity. Changing storage requires reviewed pins. Neither native job receives storage credentials. Only the operation step receives its environment's access keys. Inspect the review job summary, event payload, SHA, action and plan digest before allowing each job. Reject reruns. A new deployment is a new approval.

Each channel has one Actions group for ordinary writes. Previews and verification use the run ID. Signed pauses use a separate group for each platform selection (`mac`, `windows` or `all`) and bad version. Only another pause with the same scope and version can replace a waiting pause. Running jobs are never cancelled by this grouping. The existing conditional feed write decides which operation commits. A pause can bypass an unfinished journal. If it wins, the promotion fails. If promotion wins, the signed pause is stale. After cancellation, timeout or conflict, freeze promotions, check the public feed, then preview and approve again. Use recovery for an incomplete ordinary operation.

To withdraw a release, follow four steps.

1. Freeze promotions and confirm the public sequence, affected platforms and version.
2. Submit the pause preview, approve the environment and review the resulting feed.
3. Sign the exact preview offline, submit the signed deployment and approve the environment.
4. Confirm successful public readback of the signed sequence, pause and revocations. If the sequence changed, start again from step 1. A failed or cancelled run alone cannot establish the public state.

A plan checks the public prerelease against a separately approved checksum-list digest, commit and successful first publishing run. Windows checks the signed EXE with Authenticode. macOS uses `mac-update.mjs` on both DMGs to check the notarized apps and preserve the exact ZIPs and digest mappings as immutable run artifacts. These artifacts contain only public release material. Approve their visibility before starting. The host verifies the artifact run and publishing jobs, downloads installers again and rechecks every digest. Retain the artifact run for recovery (14 days). Keep an approved independent copy of the original ZIPs. Regenerating ZIPs can change bytes. Recovery with a missing artifact or changed host requires separate review.

Every change starts with a read-only preview. Download `next-preview` from that exact run. Independently inspect the whole request, feed, installer evidence, versions, revocations and validity. Compare the preview file hash to the job output. The offline command signs the feed and a separate authorization binding its digest to the operation, plan digest, artifact run, timestamp and reviewed workflow SHA. Use a clean, offline, matching build and the existing protected signer. Never supply signing material to Actions. Only the signed public JSON returns. Within one hour, submit that JSON unmodified. The worker repeats the dry run, reconstructs any apply plan in private temporary storage, checks both signatures and verifies public readback. A concurrent change during pause requires a fresh preview and signatures. The offline signer cannot authorize a different payload automatically.

Minimum versions default off. Only a test `floor` request can set one. Use `floor` with `clear` or `renew` with `clearFloor: true` to remove it before continuing. Client enforcement remains disabled pending durable input recovery, a new-task-only gate in the editor and verified export and quit paths.

## Test-channel replay

Use an empty test origin for this sequence. Preserve existing history if already populated and choose two higher, approved releases instead. Use the same two signed versions for Windows x64 and for each Mac architecture. Public EXEs are the Windows update bytes. Mac DMGs supply the signed, stapled apps for update ZIPs. Published beta.3 and beta.4 are suitable as package inputs after verification. Neither public app follows the test feed. The read-only probe below runs the v2 adapter against the test root, without an installer. Interactive acceptance needs a separately approved test-pinned older build and higher target. The reserved beta.999 client cannot upgrade to beta.4.

On the operator machine use Bash, jq, gh, Node 26 and a reviewed checkout with `pnpm install --frozen-lockfile && pnpm typecheck`. Start with the approved commit, publishing run and SHA-256 of the exact SHA256SUMS bytes for each release. All request bodies are public. Store only public metadata in the deployment. Each `submit_test` prints its deployment ID. Find the associated Actions run by that ID, approve it, and require successful completion before the next step except the deliberate interruption.

~~~bash
set -euo pipefail
umask 077
repo=nexu-io/open-design
work=$(mktemp -d)
submit_test() {
  jq -ce 'select(.channel=="test") | {ref:"next-beta-rehearsal",task:"next-sync",environment:"next-updates-test",production_environment:false,auto_merge:false,required_contexts:["next-gate"],payload:.}' |
    gh api -X POST "repos/$repo/deployments" --input - --jq .id
}
plan_test() {
  jq -n --arg version "$1" --arg run "$2" --arg commit "$3" --arg sums "$4" --arg base "$5" --arg p "$6" \
    '{channel:"test",action:"plan",commit:$commit,sums:$sums,args:{tag:("desktop-next-v"+$version),"candidate-run":$run,baseline:$base,mac:$p,windows:$p}} + (if $p=="10" then {interruptAfterJournal:true} else {} end)' | submit_test
}
preview_test() {
  local extra='{}'
  if [[ $# == 4 ]]; then extra=$4; fi
  jq -n --arg action "$1" --arg sequence "$2" --argjson args "$3" --argjson extra "$extra" \
    '{channel:"test",action:$action,args:($args+{sequence:$sequence})}+$extra' | submit_test
}
verify_test() { preview_test verify "$1" '{}'; }
collect_test() {
  gh run download "$1" -R "$repo" -n next-preview -D "$work/$1"
  jq . "$work/$1/preview.json"
  shasum -a 256 "$work/$1/preview.json"
}
apply_test() { submit_test < "$work/$1/approved.json"; }
~~~

Repeat this approval cycle for every preview. Replace RUN with the preview workflow run ID. Transfer only preview.json to the offline machine and approved.json back to the same numbered directory. The approval command reads the Ed25519 PEM from standard input. Connect it directly to the existing credential provider with shell tracing off.

~~~bash
collect_test "$RUN"
# On the offline signer after independent review, in a fresh directory:
set +x
node packaging/release/next-host.mjs approve preview.json "$APPROVED_PREVIEW_SHA256" approved.json < "$PROTECTED_KEY_FILE"
# Back on the operator machine:
apply_test "$RUN"
~~~

The following commands are individual checkpoints. Complete the approval cycle at every comment marked approve. Verify commands require environment approval and no offline signature.

~~~bash
plan_test 1.0.0-beta.3 "$RUN3" "$COMMIT3" "$SUMS3" none 100  # approve
verify_test 1
plan_test 1.0.0-beta.4 "$RUN4" "$COMMIT4" "$SUMS4" 1.0.0-beta.3 10  # approve
# Expect exactly "Rehearsal interrupted after journal PUT". Keep the original preview RUN.
# Check the public feed is still sequence 1. A pending journal prevents a full verify.
curl -fsS https://desktop-updates-test.open-design.ai/next/feed-v2.json | jq -e '.payload.sequence==1'
apply_test "$RUN"  # identical signed request, fresh environment approval
verify_test 2
preview_test promote 2 '{"tag":"desktop-next-v1.0.0-beta.4","mac":"50","windows":"50"}'  # approve
verify_test 3
preview_test promote 3 '{"tag":"desktop-next-v1.0.0-beta.4","mac":"100","windows":"100"}'  # approve
verify_test 4
preview_test floor 4 '{"min-version":"1.0.0-beta.4"}'  # approve test policy only
verify_test 5
preview_test renew 5 '{"hours":"336"}' '{"clearFloor":true}'  # approve
verify_test 6
# In separate terminals, wait at each prompt. No installation or OS launch.
node packaging/release/next-recheck.mjs win32-x64 1.0.0-beta.3 1.0.0-beta.4
node packaging/release/next-recheck.mjs darwin-arm64 1.0.0-beta.3 1.0.0-beta.4
node packaging/release/next-recheck.mjs darwin-x64 1.0.0-beta.3 1.0.0-beta.4
# In the operator terminal:
preview_test pause 6 '{"os":"all","bad-version":"1.0.0-beta.4"}'  # approve
verify_test 7
# Return in all probes. Require PASS for each staged download before rollback.
preview_test rollback 7 '{"from-version":"1.0.0-beta.4","rollback-to":"1.0.0-beta.3"}'  # approve
verify_test 8
~~~

The final feed retains the beta.4 revocation. A client already on beta.4 needs a higher repair. To renew a normal feed, preview `preview_test renew 8 '{"hours":"336"}'`, approve it and verify sequence 9. For an expired interrupted apply, preview a fresh plan with the original commit, sums, args and bundle run, adding `recover:true` and omitting the interruption switch. Review the new sequence and issue a fresh approval.

## Local verification

Use Node 26 and the locked workspace install. Run `pnpm typecheck` then
`node --test packaging/release/next-sync.test.mjs packaging/release/next-sync.integration.mjs packages/desktop-adapters/tests/feed-v2.test.ts packages/desktop-adapters/tests/update-feed.real.test.ts apps/desktop/tests/update-feed-cli.test.ts`.
The dependency-free draft job can run the transport test alone. The full sync suite runs under pnpm test and fails on missing build products. It uses in-memory stores and ephemeral test signatures. Run the end-to-end rehearsal alone with
`node --test --test-name-pattern="rehearses protected" packaging/release/next-sync.integration.mjs`.
Expect sequences 1 through 8, a lost journal acknowledgement, 10/50/100 percent, a test floor, clearing the floor, a denied staged install and a rollback that retains the revocation.

## Contract

`feed-v2.fixture.json` freezes the unsigned test payload. Each fixture package consists of its filename in UTF-8. Sign canonical JSON in the primary generic domain. The complete envelope must fit in 16 KiB. Reject unknown fields, bad windows, unexpected names and duplicate architectures. The path under the selected root is `<version>/<filename>`. Only HTTPS on that root is allowed. Do not follow redirects.

The client must persist the returned checkpoint before using a verified feed. Pass null only on confirmed first use. Persist the private 16-byte random seed separately. The cohort input is UTF-8 product, channel and platform each followed by NUL, then the raw seed. Both Mac architectures share a bucket. Recheck online with the staged version and digest before committing. A missing admission never blocks work. Floor enforcement defaults off. An unseen higher sequence cannot protect a fresh install against replay of an older unexpired signature.

## Host contract for standalone use

`--config` names a reviewed, operator-controlled ES module outside the checkout. Never load it from a candidate or plan directory. It exports public `test` and `beta` descriptors and `connect(channel)`. The two descriptors require separate bucket names, matching channel labels, prefix `next/`, and these exact public roots.

| Channel | Root |
| --- | --- |
| test | https://desktop-updates-test.open-design.ai/next/ |
| beta | https://desktop-updates.open-design.ai/next/ |

Provision distinct restricted identities outside the tool. The connector returns only the selected channel and bucket, its R2 endpoint, an isolated AWS CLI environment, the trusted Ed25519 public PEM as `publicKeyPem`, and these functions. No ambient profile, production fallback or write access to other prefixes is needed. The host authenticates evidence, verifies platform signatures and enforces approvals. The built-in workflow imports the reviewed module directly and keeps all candidate files in separate data directories. The CLI cannot determine the actual scope of an externally supplied identity.

- `candidate(tag, run)` returns verified public prerelease evidence with `version`, `platforms` (apple/windows), numeric `run`, reviewed 40-character `commit`, `baseline`, `verified: true`, GitHub `jobs` including steps, and `files` keyed by exact filename (Buffers). Supply both update packages and DMGs, plus the original public SHA256SUMS covering only DMG and EXE installers in platform order. For each native-job ZIP supply verified mac-update.mjs evidence in `updates[zipFilename] = { dmg, zip }` with the source and output SHA-256 digests. Reconcile the separate ZIP evidence with the public installer page before setting verified. Reserve memory for all candidate bytes and one origin readback. No ZIP is built here.
- `githubLatest()` returns the current public Latest identity. A change stops promotion.
- `sign(feed, { sha256, approval })` verifies the approval against the approved plan and returns deterministic envelope bytes as a Buffer. Use the existing signing pipeline. Credentials and private keys never belong in arguments, plan files or logs.
- Enable `floorEnabled` only after separate approval of the client task protection. The floor command is refused while disabled. To remove inherited floors without re-enabling enforcement, approve renew with --clear-floor. A pause always clears the affected floor and removes both while disabled. Default to 100 for each enabled OS and explicitly pass 0 for absent systems. Never infer percentages from blank input.

## Pending approval for every external operation

These are command templates. Use the protected workflow above for hosted operations. These lower-level templates require a separately provisioned host. Resolve every variable before requesting approval. Serialize writers per channel. First run each operation with `--dry-run`, including plan and verify. Remove that flag only for the separately approved operation. A preview never creates a local plan, signs or uploads. For apply, use the SHA-256 of the exact plan.json created by plan. For other changes, use the digest from that command's preview. Reuse its millisecond timestamp with `--at` and its arguments within one hour. Never reuse another action's approval.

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

An emergency pause approves the system and bad version in the selected channel and approval window. Only an independent host with an online signer may treat the sequence as an observation and retry a competing promotion under the same approval for up to four total attempts. The protected workflow binds its offline signature to an exact feed. A changed sequence requires another preview and new signatures. The conditional live write stops the origin feed. Confirm withdrawal only after successful public readback of the new signed feed and revocations. It then fences historical and journal writes. If the public feed fails readback after a pause or rollout, the command exits with status 1. The origin retains the new feed. Users may still receive the previous policy. Freeze promotions and verify the new sequence publicly before resuming. A stale historical latest.json during pause remains a warning. Inspect cleanup warnings and preview another pause if needed.

For a bad release pause first. Check bridge exposure separately and obtain approval for any v1 withdrawal. Rollback restores only paused platforms from a signed full snapshot and keeps revocations. Mixed versions preserve the previous uniform baseline. Already upgraded clients reject downgrades. Publish a higher repair for them.

Before bridging, revert the sync commit to remove this tool while preserving v1 and the policy library. The policy commit can then be reverted independently of v1. Sync consumes the policy contract and cannot run without it. After bridging, retain a working renewal, pause and forward-repair path before removing either component.
