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
   `0004_design_project_moves.sql` to the isolated Design database.
   The migration adds move receipts. Existing Shelf project IDs are retained.
2. Read `GET /api/workspace/directory`. Validate the selection with
   `GET /api/workspace/context` in the current tab. Use
   `workspaceScopeHeaders` from `apps/web/src/collab/workspace-identity.ts`
   to send `x-od-workspace-id` and `x-od-workspace-member-id` on each call.
   Navigations that cannot supply headers use `workspaceId` and
   `workspaceMemberId`. Conflicting selections fail. Do not retry against
   the personal workspace.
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

## Worker and MCP integration

The running cloud service exposes `runtime.design.integration` to trusted
server code. The worker owns queue storage, remote cancellation and the
actual metered submission. The following steps use the session authenticated
by the server. Never accept a credential reference or task binding from a
browser payload.

1. Call `pilot.prepare(browserPilotCredential(session, workspaceId), operation)`.
   Set `action` to `pilot.start` or `media.generate`, choose the request ID once,
   and include the project ID or an explicit null. Verify each other attachment
   using its own project. Persist the returned binding with the queued task.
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
   request ID and an authorized CLOUD service credential. A lost reply
   requires reconciliation under the same request ID.
4. Bind each registered tool with `integration.bindTool(binding, resolver)`.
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
