# Design Studio cloud projects v1 — proposed contract

Status: contract only, no deployed service or new user-facing feature. Applies to Design Studio's
independent fixed Test and private staging. Neither Game phase 2 delivery nor phase 3 start depends
on Design. Do not take Motion's existing `/design` route. The platform owns mount/routing and
identity integration, not Design data. New capabilities require UI and `od` CLI against the same API.

## Data and authority

A project belongs permanently to one AMR workspace (personal/team) and its creator. v1 is
private to that owner even inside a team workspace; sharing, transfer, deletion and ACL changes
require a separate product decision. The server authenticates the actor (verified session/CLI),
resolves current membership from AMR and applies `designCloudWorkspaceAccess` for create/list,
`designCloudProjectAccess` for resource operations with the persisted owner. The request workspace is a
selector, never authority. Actor/ownerActorId is the canonical AMR appUserId resolved by the
server in this environment (not an unverified sub or workspaceMemberId); membership must belong
to that authenticated actor. Rejoining with the same appUserId permits only that actor's own projects
when membership is active again. Do not trust client-supplied member IDs, roles or scope hints.
Resolve membership for every operation, including retries/assets/preview; recheck at write/finalize
boundaries and fail closed if authority unavailable. Existing lifecycle/permission semantics govern reads and writes.

| PG record | Key / immutable facts |
|---|---|
| Project | (workspaceId, projectId), ownerActorId, createdAt, name (fixed in v1), nullable headRevisionId |
| Revision | (workspaceId, projectId, revisionId), parentRevisionId, restoredFromRevisionId, complete snapshot, actorId, committedAt |
| Blob | (workspaceId, projectId, sha256), size, private server-generated object key/version, verified state |
| Mutation receipt | (workspaceId, authenticated actor, mutationId), operation + target + canonical request hash, original successful response/status |
| Preview lease | (workspaceId, projectId, revisionId, leaseId), actor, pending/ready/failed, expiry, isolated origin/build digest |

All reference constraints include workspace/project; filter every project list/query/job by ownerActorId.
Storage keys and caches carry that scope. Equal digests in two projects are not shared authority or a
cross-project deduplication API. IDs are opaque, server-assigned and URL-safe. Blob keys are never
accepted from clients. Enforce quotas before allocation. Audit actor, workspace, revision, operation,
outcome and request ID; no content, cookies, preview tickets or secrets in logs.

The snapshot is a complete logical file manifest with explicit entry and format, not a diff, local
SQLite, absolute path, symlink, daemon settings, agent home, credentials, or whole directory dump.
Import requires user selection and explicit destination; reject unsupported files without altering
the original local project. v1 candidate limits: 500 regular files, 20 MiB/file, 100 MiB/revision;
portable ASCII relative paths (max 255 bytes/segment), unique ignoring case, no file/directory
aliases. Validate before materialization; use immutable verified bytes. These deliberately narrow limits need product signoff.

| Candidate format | Representative fixture to sign (not yet supported) |
|---|---|
| html | HTML entry + CSS, JS and image; preserve edit and relative references |
| react | JSX/TSX entry + source and assets; render in pinned, offline build runtime |
| deck | Existing HTML/deck source + slides, assets and notes; preserve slide ordering |
| markdown | Markdown + linked image; preserve source and rendered text |

No general Next/Vue/server runtime, arbitrary install hooks, external directory, plugins, agent chat
or model settings migration promised here. The old client remains usable locally. Files outside the
v1 path/format profile stay local or go through an explicit, lossless conversion with receipts.

## HTTP v1

Proposed prefix `/api/design/v1/workspaces/{workspaceId}/projects` (P must confirm exact route
ownership in Test before mounting). All success DTOs are in `@open-design/contracts` (`designCloud*`).
JSON (max 512 KiB) except raw blob PUT/GET; responses private/no-store. For blob downloads use
application/octet-stream, attachment, nosniff and CSP `default-src 'none'; sandbox`; no active content on Studio origin.
Cookie-authenticated mutations require exact approved Origin and CSRF verification; CLI uses verified
CLI identity, not copied browser cookies. All POST bodies require application/json; blob PUT requires
application/octet-stream. Wrong content type: 415 UNSUPPORTED_MEDIA_TYPE.
`P` = prefix; `J` = P/{projectId}. No fallback to the legacy local project API.

| Operation / authority | Request | Success |
|---|---|---|
| Create (write) | POST P, Create | 201 Project (head null) |
| List (read) | GET P?cursor=&limit= | 200 ProjectPage |
| Reopen (read) | GET J | 200 Project; fetch its returned head exactly, or empty state |
| Stage (write) | PUT J/blobs/{sha256}, raw bytes | 204 after byte-count/hash verification (repeat identical bytes: 204) |
| Save (write) | POST J/revisions, Save | 201 Revision |
| History (read) | GET J/revisions?cursor=&limit= | 200 RevisionPage |
| Read (read) | GET J/revisions/{revisionId} | 200 Revision |
| Download (read) | GET J/revisions/{revisionId}/blobs/{sha256} | 200 raw bytes, only if referenced by that revision |
| Restore (write) | POST J/restore, Restore | 201 new Revision |
| Preview start/renew (write) | POST J/revisions/{revisionId}/preview, {} | 200 ready Preview or 202 pending PreviewStatus |
| Preview poll (read) | GET J/revisions/{revisionId}/preview | 200 ready or 202 pending PreviewStatus |

List newest first (creation/commit time + ID tie-breaker), default 50, max 100, opaque cursor bound
to actor, workspace and collection (incl. project), authenticated against tampering, null nextCursor at end.
Timestamps are UTC RFC3339 with Z suffix; cursors decode on N/N−1. Reopen never guesses from an ID alone.
Errors use existing ApiErrorResponse: 401 UNAUTHORIZED before membership lookup; 404 NOT_FOUND
for non-member, out-of-scope or missing resource (indistinguishable); 403 FORBIDDEN for authorized
read-only member attempting write; 400 BAD_REQUEST for malformed request; 409 CONFLICT for stale
base, missing verified blob, or mutation ID reused with a different canonical request; 413
PAYLOAD_TOO_LARGE for quotas; 422 VALIDATION_FAILED for unsupported schema/format, digest/size
mismatch or invalid preview build; 429 RATE_LIMITED for rate excess; 503 UPSTREAM_UNAVAILABLE for
unavailable authority/storage/build. Safe `details.reason` values: `stale_base`, `missing_blob`,
`mutation_mismatch`, `unsupported_snapshot`, `preview_build_invalid`;
never include another tenant's existence or metadata.

## Commit, preview and recovery invariants

- Stage privately; stream and verify actual length and SHA-256 on every PUT, including repeats.
  Reject mismatches (422), never replace an existing verified object's key/version; identical bytes
  return 204. Enforce streaming 20 MiB/file and environment quotas before recording a durable version.
  For create, save and restore, serialize on the unique mutation receipt key in the same PG transaction as the
  project/revision/head write. After reauthorization, identical replay returns the original result
  even if head advanced; different payload/target conflicts. Hash normalized validated requests
  (sorted object keys, preserved array order, canonical UUIDs). Receipts last as long as projects.
  Save locks the project and referenced blob rows; each must be verified, non-retired and in scope,
  with manifest bytes == verified Blob.size. Recompute total from verified sizes (100 MiB cap).
  Check head == baseRevisionId (null only for first commit), insert immutable revision, update head.
  A failed upload or CAS conflict leaves old head intact; no silent last-writer-wins.
- Restore uses the same CAS, copies a committed source snapshot in this same project into a new
  revision with parent=current head, restoredFrom=source. Never rewind/delete history. Preview pins
  an exact committed revision, not "latest", and never changes head. POST deduplicates in-flight
  work by actor/workspace/project/revision (pinned v1 renderer profile); returns pending immediately.
  GET polls read-only, never starts builds or renews leases. Only publish ready after rechecking
  write authority; start/renew requires active writable workspace (locked/past_due/deleting: 403),
  existing lease fetch/poll requires read authority and, when ready, unexpired lease. If write authority
  is revoked while pending, cancel and report 403 (404 if owner/membership lost); no ready lease.
  Bound build time; on timeout mark failed, not indefinitely pending. Invalid content/build: 422; unavailable
  build service: 503; expired/missing lease: 404 (POST may renew). Never substitute another revision.
- Preview URL identifies a lease (no query, fragment or userinfo), never authority. Use a separate
  site from Studio's cookie domain and one content origin/lease. v1 opens a top-level preview (also
  from CLI); no iframe dependency. A trusted preview login broker on a distinct fixed origin uses
  independent authentication with an exact registered callback, verifies same AMR actor/membership
  and lease, then transfers a one-time short-lived lease/origin-bound proof via top-level form POST
  (not a URL, never a Studio cookie/token). The lease origin verifies broker Origin, proof and state,
  consumes it once and sets a host-only HttpOnly Secure lease cookie; untrusted content starts only
  after exchange. Every resource checks actor, current read membership, exact lease/revision and expiry
  (max 5 min from ready); no parent-domain cookie or credentials in renderer/build. Previously downloaded
  bytes cannot be recalled. Sandbox/strict CSP and no arbitrary outbound network; no public sharing,
  no shared cache. If independent handshake or isolation fails in real browsers, leave preview disabled.
- Retain all verified object versions, including uncommitted staged bytes, for v1; no destructive
  GC of persistent blobs or committed content (quota counts staged too). Only incomplete uploads/
  ephemeral preview outputs in separate temporary namespace may expire, never referenced by revisions.
  Freeze Design writers/jobs for data recovery, restore PG and paired object versions to isolated target,
  invalidate uncommitted blob receipts and preview leases, verify committed sizes/hashes and mutation
  receipts before promoting only Design's data endpoint.
- Contract version is separate from deployment version. v1 snapshot schema is closed; response
  envelope additions are optional/ignorable, existing fields never change meaning. N−1 cloud
  stable must read/edit/preview N-created v1 projects, N reads N−1 projects. Do not enable writers
  emitting new schema/format or drop required DB columns until stable supports them. Unknown
  snapshots fail closed (no rewrite); new format/schema needs a distinct negotiated migration.
  Expand DB first; defer contract/drop until outside rollback window. App rollback selects only
  Design pointer, keeps same DB and object store, never restores a stale DB as version rollback.

## Verification

`packages/contracts/tests/design-cloud.test.ts` checks wire shapes, manifest invariants, format
admission and verified workspace policy. It is **not** evidence of persisted state or live auth.
Before Design alone can mount in staging, run actual HTTP + browser acceptance against isolated
Test using two synthetic workspaces A/B with independent memberships:
1. For each signed format, A and B create, stage, save, edit, save, reopen in fresh session, fetch
   exact bytes and preview both revisions. Compare hashes and screenshots/semantic content.
2. A's actor cannot list/read/write/stage/download/restore/preview B; cover revoked membership,
   locked write, wrong project binding and preview lease expiry. another member of the same workspace must not read the owner's project. A dual member must explicitly
   select each scope. Assert no side effects in both data stores.
3. Verify stage repeats/size mismatches and revision quota from actual stored sizes; simultaneous saves from one base: one commit, one 409. Replay after lost response gives same
   revision; interrupt storage/upload/DB commit and confirm old head. Restore r1 from r2 into r3.
4. Read/edit/preview N−1 data on N and N data on N−1 with the same database, mix old/new API
   replicas; switch only Design pointer and repeat. Verify Game/Motion continue unchanged.
5. Restore paired Test backup to isolated scratch target, verify every referenced blob, restore
   receipt replay and document measured RPO/RTO. Repeat in private staging with same image digests,
   separate resources and real workspace identity. Product signs format fixtures before any rollout.
