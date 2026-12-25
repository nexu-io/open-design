# Desktop beta release checklist

The release lead owns the SHA and evidence. The signing operator checks identity,
the independent approver checks the exact run and bytes, and on-call owns the
[stop decision](INCIDENT.md). Copy the [acceptance record](../../docs/qa/desktop-parity.md)
for every release. Keep beta.1 and beta.2 on their original instructions.

## Candidate

1. Freeze the reviewed next commit, clean next-ci run, beta manifest, notes and
   three target baselines. Record each previous good release ID, tag, peeled
   commit, installer length and SHA-256 from independent records. Never infer
   a baseline from Latest. An absent baseline means **untested**. Record why
   and obtain an internal signed baseline before expanding.
2. Follow the [signing runbook](../rehearsal/README.md). Check the Certum queue,
   recipient fingerprint, expiry and decryption on the approved receiver.
   Rehearsal uses isolated snapshots, synthetic drafts, local responses and
   telemetry off. Exercise offline, corrupt bytes and interrupted recovery
   before the successful upgrade. Keep .999 out of production.
3. Record the real commands, operator, owner and company approvals, cost cap,
   target, rollback owner and expiry before each external action. All commands
   below are **pending approval**, including rehearsal. Use Bash with
   `set -euo pipefail` and values from that record.

```bash
repo=nexu-io/open-design
test "$(git rev-parse "${sha:?}^{commit}")" = "$sha"
git merge-base --is-ancestor "$sha" origin/next
# Rehearsal only, after both-platform selection is supported and approved
gh variable set NEXT_BETA_REQUEST_SIGNING -R "$repo" --body both
git push origin "$sha:refs/heads/next-beta-rehearsal"
# Restore selection after the run. Delete the variable if originally absent.
if test -n "${previous_selection:-}"; then
  gh variable set NEXT_BETA_REQUEST_SIGNING -R "$repo" --body "$previous_selection"
else
  gh variable delete NEXT_BETA_REQUEST_SIGNING -R "$repo"
fi
```

## Draft and publication

Use the [publication procedure](README.md) for protection checks. After the
first approval, run only `git push origin "$sha:refs/heads/next-beta-publish"`.
Approve next-beta-publish-signing for that first hosted attempt. Inspect the
private draft and every native result. For beta.3 require both DMGs, Windows
Setup and SHA256SUMS only. Compare each installer to the reviewed signing
output. Keep SBOMs in GitHub attestations and ZIPs on the update channel.
Build the Mac update ZIP only from the verified public DMG.

Obtain separate authorization for the permanent tag, public bytes, network
costs and permanent attestations. From the authorized App run

```bash
gh api --method POST "repos/$repo/git/refs" -f ref="refs/tags/${tag:?}" -f sha="$sha" --jq '{ref,object}'
git fetch origin "refs/tags/$tag"
test "$(git rev-parse 'FETCH_HEAD^{commit}')" = "$sha"
```

Approve next-beta-publish for the same draft. Record its ID and confirm Latest
is unchanged. A timeout can follow a successful write. Inspect the ID first.
Never rerun publication to repair a check.

## Proof preflight and partial publication

Before staging any subject, validate all three inventories against the closed
[CycloneDX 1.6 JSON structure](https://github.com/CycloneDX/specification/blob/1.6/schema/bom-1.6.schema.json)
used by the generator. The offline validator rejects fields outside this
subset. Then check every installer binding, digest, component reference and
dependency path from the application. Workspace hashes cover the sorted
relative file inventory of each packaged module. The excluded lockfile
connects build and other-platform inputs without marking them as shipped.
Any failure stops the entire batch before the first public write.

After anonymous byte verification the hosted job performs four sequential
writes. First it records one provenance statement for the three installers
and SHA256SUMS together. Then it binds one SBOM per installer in Apple silicon,
Intel and Windows order. These writes are permanent and non-atomic.

If any step fails or times out, freeze feed changes and expansion. Record the
release ID, SHA, run, step, subject digests and existing proof links. Verify
each subject and predicate below, including the interrupted step. A timeout
can follow a successful write. Keep missing or ambiguous proofs marked
incomplete. Never rerun publication or replace public bytes to repair proof
coverage. Escalate to the release lead for separate approval of missing
proofs against the same reviewed bytes or a higher corrected release. A
withdrawal cannot remove already issued proofs. Recheck the entire set
before reopening the feed.

## Public verification

Require anonymous inventory, checksum, signature, clean launch and previous
version recovery evidence per target. With recent gh, verify each downloaded
installer against the independently recorded commit in a clean directory.
The CycloneDX predicate contains the SBOM. Save the verified JSON with the run.

```bash
gh release download "$tag" -R "$repo" -p "${pkg:?}" -p SHA256SUMS
verify=(-R "$repo" --signer-workflow "$repo/.github/workflows/next-beta-proof.yml"
  --source-ref refs/heads/next-beta-publish --source-digest "$sha" --deny-self-hosted-runners)
gh attestation verify SHA256SUMS "${verify[@]}"
awk -v f="$pkg" '$2==f{print;n++} END{exit n!=1}' SHA256SUMS | shasum -a 256 -c -
gh attestation verify "$pkg" "${verify[@]}"
gh attestation verify "$pkg" "${verify[@]}" --predicate-type https://cyclonedx.org/bom --format json > verified.json
```

A public release alone never authorizes a feed change. Require all checks
and the exact immutable update bytes to pass isolated upgrade before separately
approving v1 bridge and v2 publication. Record both read-backs and their
expiry. Keep v1 renewal and pause available for older clients.
