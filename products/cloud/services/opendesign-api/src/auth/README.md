# Design authorization and integration checks

Use the browser session on the application origin. The server resolves AMR
membership for the selected workspace at the time of each operation. Only
`owner`, `admin` and `member` are accepted. A role never confers general
access to private projects. Write checks follow AMR's effective access.
Locked workspaces remain readable, including authorized HTML and ZIP exports.
An unknown write decision suspends writes. A past-due workspace with a
current write grant remains writable.

## Browser and project integration

1. Use `AUTH_MODE=oidc` with the existing OIDC, Redis, PostgreSQL, AMR and
   Shelf configuration. Apply the cloud migrations through
   `0013_design_platform_member_removals.sql` to the isolated Design database.
   The runner recognizes previous move and Pilot filenames by their exact receipts.
   Leave old receipts in place. Existing Shelf project IDs are retained.
2. Read `GET /api/workspace/directory`. Validate the selection with
   `GET /api/workspace/context` in the current tab. Use
   `workspaceScopeHeaders` from `apps/web/src/collab/workspace-identity.ts`
   to send `x-od-workspace-id` and `x-od-workspace-member-id` on each call.
   Navigations that cannot supply headers use `workspaceId` and
   `workspaceMemberId`. Conflicting selections fail. Do not retry against
   the personal workspace. Scope tab selections to the authenticated
   session's `credentialRevision`. Discard them on logout or a revision change.
   Explicit switches use `PUT /api/workspace/active` with both IDs and
   `expectedCredentialRevision` to persist the Design session default. Existing
   tabs revalidate their own selection without overwriting that default.
3. Pass the same selection to project, comment, export and publication
   requests. The delivery service binds Contract A with `bindAuthorize`.
   Handlers that hold a database lock pass the transaction through
   `DesignAccessRequest.db`. This field is server-only.
4. For balances use `GET /api/workspace/billing?scope=workspace&workspaceId=…`.
   Include both headers. Keep an unavailable balance unknown. AMR owns
   entitlements, funding, charging and compensation. A billing summary
   cannot authorize a model or settle an operation.

| Operation | Request | Result to check |
| --- | --- | --- |
| Move | `POST /api/design/projects/{id}/move` with `destinationWorkspaceId` and a stable `requestId` | Both spaces must allow writes. Personal and team moves retain versions, comments and Shelf identity. The destination starts private. Old links stop working. |
| Trash | `POST /api/design/projects/{id}/trash` and `GET /api/design/trash` | Only the owning account and membership can manage the entry. Publication stops. |
| Restore or delete | `POST /api/design/projects/{id}/restore` or `/delete` with the exact `deletedAt` string from the list | Stale operations fail. Restoring cannot reactivate a link. Permanent deletion removes Design records and leaves shared Shelf data intact. |
| Private preview | `POST /api/design/projects/{id}/preview-token` with `versionId`, `path` and both headers | Use the returned URL for one file. Obtain a separate URL per asset. GET and HEAD recheck the original session, membership and version on the isolated preview host. |
| Membership | `GET /api/workspace/members/console` with both headers | Navigate to the AMR console for this workspace. AMR authenticates the user separately. |

Set `OPENDESIGN_CONSOLE_URL` to the console base including its path prefix.
The direct invitation and member handlers require a trusted per-session
`resolveUserAuthorization` provider passed to `authRoutes`. The default OIDC
session has no AMR member-management bearer credential. Without a provider,
use the console. Never substitute a service key or forward a browser cookie.
Keep the preview and application origins distinct. Private preview needs a
dedicated random `DESIGN_PRIVATE_PREVIEW_SECRET` of at least 32 bytes, shared
by preview replicas. Exclude preview URLs from logs. Public snapshot links
use a separate publication route and cannot authorize private reads.

Send `x-od-console-intent: invite` or `members` to open the matching AMR
console view. The server checks the selected membership and its current
capabilities before returning the destination. After checking the exact URL,
the cloud client adds `workspaceScope=invite` for invite navigation only.
AMR resolves this request in the target workspace without changing the
account default. Older consoles can still require switching confirmation.

### Removal through the AMR console

Deploy AMR support for `includeMemberRemovals=1` on the internal identity
lookup first. Only the Cloud service can request this evidence for a
specific team and its active owner. OD checks when the owner lists projects
or opens an unavailable project. A 404 alone proves nothing. Match AMR's
removed membership to a unique former user in that team's project records,
and verify that the recorded recipient still matches the current owner.
The transfer preserves project visibility. Authorize the next read afresh.
Missing evidence leaves ownership unchanged. A subsequent visit retries
pending transfers. This recovery path does not guarantee immediate delivery
of console events to workers.

## Mounted Design request assertions

The standalone listener keeps browser OIDC. With `DESIGN_PLATFORM_VERIFIER_FILE`
and `DESIGN_PLATFORM_PARTITION` unset, no mounted listener exists.
An isolated test deployment needs explicit
`AUTH_MODE=oidc`, the existing AMR, Redis, PostgreSQL and Shelf settings, a
separate `DESIGN_PLATFORM_PORT`, and an absolute path to a JSON verifier file.
An unset or blank `DESIGN_PLATFORM_HOST` defaults to loopback. Keep the port
distinct from both `PORT` and `METRICS_PORT`. Restrict ingress to the gateway.
Use a separate preview hostname from both the standalone and platform hosts.
Leave static frames and browser login on their own routes.
Keep the external MCP endpoint and project token management on the standalone
listener. Never log the assertion or archive token.

For the fixed Test gateway, set `DESIGN_PLATFORM_PARTITION=fixed-test` on
the API container independently of the verifier volume. Use the internal
listener on `DESIGN_PLATFORM_HOST=0.0.0.0` and `DESIGN_PLATFORM_PORT=4510`
behind a ClusterIP Service with gateway-only ingress. The shared Test site
requires its own `shared-test` pin. Startup fails if the file is missing or
belongs to another site. The default partition is `local`, which requires
a numeric loopback listener. Remove both settings to disable the mount.

The file contains a `partition` of `local`, `fixed-test` or `shared-test` and
a nonempty `keys` array. Each entry specifies a unique `kid`, an Ed25519
SPKI public PEM in `spki`, and integer Unix seconds `start` and `end` up to
24 hours apart. Local tests also require an exact loopback `localOrigin`.
Pin separate keys per partition. Load new keys on every verifier before
changing the signer. Retire old keys after the last assertion expires.

The gateway validates its source session on every request and signs the
exact upstream target, method, origin, selected headers and body for 30
seconds. Each retry needs a new assertion. Share a non-evicting Redis store
among replicas for nonce consumption. The server buffers at most 16 MiB
of JSON or 100 MiB for an archive blob per request. Bound concurrent uploads
at ingress. No browser credential is issued.

Mounted `GET /api/analytics/config` requires the same signed request and
live membership as other mounted reads. It returns the standalone browser
configuration. Lens accepts a single W3C version 00 `traceparent`,
`x-request-id` (up to 128 characters), `x-tracert-session-id` and
`x-tracert-anonymous-id` (up to 256 each). IDs may contain ASCII letters,
digits, dots, underscores, colons and hyphens. Invalid or repeated values
are dropped before instrumentation. These unsigned fields are only for
correlation and never enter the authenticated handler request.

A unique prior OIDC mapping in `design_auth_sessions` supplies a candidate AMR
subject. Without one, access is denied. AMR must independently confirm the
account, workspace and member. The directory is limited to that workspace.
Switch in the host, then request a fresh session. Conflicting selections
issued in the same second require a new assertion in a later second.
The only read-only exceptions to the write requirement are POST
`/auth/logout` and PUT `/api/workspace/active`. Both require a signed
origin and body. Logout revokes the source binding. Confirmation rejects a
mismatched `expectedCredentialRevision` with 409 `SESSION_CHANGED`.
Issuing a preview token requires a writable platform assertion. Keep
logout records for as long as the source session can be used.

Apply migration 0013 before enabling mounted traffic on any replica. A
confirmed removal permanently blocks the former workspace, member and app
user tuple, including source sessions that have never connected. A rejoin
requires a new membership. Keep removal records independently of session
expiry. Replicas sharing a database must be able to record removals even
when only the standalone listener is enabled. A failed session update
leaves `sessions_revoked_at` null for retry on an owner's next team visit.
If the removal itself cannot be recorded, restore database access and
redeliver the trusted event after local cleanup. Do not repeat the AMR
mutation or infer a removal from a logout.

Version 1 has no logout notification or delegated authority. Without a
signed logout, a previously issued request can remain valid for its short
lifetime plus clock skew. The stock server disables mounted Pilot and
private preview. A host with independent access to live source sessions can
supply `CheckPlatformSource` to `createRuntimeFromEnv` on every replica and
worker. It must check the exact issuer, source session, subject, active
workspace and permissions, returning false on revocation and throwing on
outage. Continuations also check the Design session, original membership,
project and applicable AMR billing. A fresh request renews the seven-day
Design session. A worker cannot extend it.

Run the cloud-api tests with a disposable `TEST_DATABASE_URL` and an isolated
Redis Unix socket in `TEST_PLATFORM_REDIS_SOCKET` to include cross-replica
replay and worker recovery tests.

## Cloud project questions

The cloud editor shows **AI · Ask** only for an authenticated member with
a writable project and a server advertising `pilotEnabled`. A question uses
the saved entry file from a single revision. The server verifies the entry
against the manifest and its SHA-256 digest. It accepts UTF-8 HTML, Markdown
and plain text up to 64 KiB. The answer is plain text. This operation has
no writable project mount and does not publish changes.

![Cloud editor question panel](../../../../docs/images/opend-7301/cloud-pilot.png)

Use one trusted Pilot service origin in `PILOT_URLS` and configure a dedicated
`OPENDESIGN_PILOT_SERVICE_TOKEN` on the cloud API and its AMR authorization
service. Supply an independent 32-byte random `DESIGN_PILOT_SEAL_SECRET`
as unpadded base64url on every cloud API replica. Keep the key stable across
restarts. Changing it makes existing encrypted results and leases unreadable.
Deploy issuer checks on every AMR instance before enabling credentials.
Keep the feature unconfigured where the issuing service is unavailable.

Under `/api/design/projects/{projectId}/pilot/runs`, send the browser cookie,
both workspace headers and a same-origin JSON request for mutations.

| Request | Behavior |
| --- | --- |
| POST with `{requestId,text}` | Start once per workspace, project and request ID. A changed question or binding cannot reuse the ID. |
| GET `/{requestId}` | Observe the original input. Pending runs are also checked in the background. |
| POST `/{requestId}/cancel` with `{}` | Stop that request's dedicated session. Poll until a terminal response. |

An ambiguous submit is recovered by the same input ID. No second input
is sent. Terminal results are encrypted before grant revocation and remain
scoped to the original session and member. A removal blocks subsequent
access, including after rejoining. The optional `usage` field describes
the last model answer. Use AMR records to verify actual charges.

### Cloud CLI

A trusted caller that already owns an authenticated Cloud API session can
supply a private, single-use file descriptor. Its JSON object contains
`origin` (the exact HTTPS origin), `session` (the opaque Cloud session value),
`workspaceId` and `workspaceMemberId`. The descriptor and the prompt input
are separate. Use a fresh pipe per invocation, with the same session and
member for all operations on a request. Never copy a browser profile, put
credentials in arguments, or use AMR or Pilot service keys. The CLI does
not log in, save credentials, follow redirects or call the local daemon.
Plain HTTP is permitted only on a loopback IP for local tests.

```sh
# The embedding process provides FD 3. Use a unique ID for each new question.
od pilot start "$project" "$request" --session-fd 3 --prompt-file - --json
od pilot status "$project" "$request" --session-fd 3 --json
od pilot cancel "$project" "$request" --session-fd 3 --json
```

After a lost response, query the original request ID before taking any
further action. Cancellation does not reverse charges for work already done.

## Worker and MCP integration

The running cloud service exposes `runtime.design.integration` to trusted
server code. The worker owns queue storage, remote cancellation and the
actual metered submission. The following steps use the session authenticated
by the server. Never accept a credential reference or task binding from a
browser payload.

1. Call `pilot.prepare(browserPilotCredential(session, workspaceId), operation)`.
   For `pilot.start`, keep paid media disabled in project questions.
   For a separate authorized `media.generate` operation, pass the exact
   `mediaInput` as the third argument. Choose the request ID once, and
   include the project ID or an explicit null. Verify each other attachment
   using its own project. Persist the binding, including the media fingerprint,
   with the queued task. Preserve the original endpoint and serialized payload
   across retries. A changed request requires a new ID and authorization.
2. On every worker, including after takeover, call
   `pilot.revocation.track(binding, cancel)`. The callback must cancel the
   actual job and revoke an outstanding lease. Call the returned guard's
   `check()` at dispatch and before writeback, and `close()` on completion.
   Deliver trusted changes to `pilot.revocation.handle` on all replicas.
   Call `reconcile()` on reconnect and in the worker recovery loop.
3. Use `pilot.issue`, `renew`, `restore`, `takeover`, `retry` and `revoke` with
   the original binding and sealed lease as appropriate. The grant service
   requires its own service credential. Keep the lease out of client state,
   logs and project history. Use `pilot.media` for media with a separate
   request ID and an authorized CLOUD service credential. Video accepts
   AMR 200 (local queue) and 202 (provider queue). On a lost response or
   502/503/504, the adapter rechecks access and reads the original video
   receipt by key and SHA-256 of the exact request bytes. An unknown result
   needs reconciliation. Never create another ID to recover it.
4. For built-ins, use `integration.bindBuiltinTool(binding, policy)` with a
   server-side registry policy checking the tool and each requested action.
   Reload the original session on each check. Mounted Pilot requires live
   source write access and the original member for both read and write
   checks at mount and writeback. For external MCP,
   use `integration.bindTool(binding, resolver)` with the gateway's resolver.
   Resolve the current original credential and its tool restrictions on the
   server. MCP and browser credentials are distinct. Check visibility,
   execution, mount access and final writeback independently.
5. Feed `integration.onMemberChange` only confirmed AMR changes. Transfer
   requires the removed identity and the single verified active owner.
   Generic events can trigger a recheck but cannot supply ownership proof.
   Retry failed local reconciliation without repeating an AMR mutation.

## Validation

Run `pnpm --filter @open-design/cloud-api test` with `TEST_DATABASE_URL`
pointing to a disposable PostgreSQL database. Tests use temporary schemas,
local transport and simulated upstream responses. The browser tests exercise
the HTTP server and session store. See `tests/design-browser-access.test.ts`,
`tests/move.test.ts`, `tests/pilot.test.ts` and `tests/revocation.test.ts`.

For an integrated environment, open personal and team tabs simultaneously.
Retry one team operation after changing tabs. Match its request ID to the
original workspace, member, usage event and exactly one ledger charge.
Confirm no personal debit on rejection. Remove the member through AMR,
verify the remote terminal state, reject stale writes and preview credentials,
and verify that rejoining cannot restore the old task. Test public links and
private preview assets through the deployed gateway separately.
