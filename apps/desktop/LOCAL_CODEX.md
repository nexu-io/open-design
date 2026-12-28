# Local Codex turns

This draft keeps local execution off by default. The packaged bootstrap currently uses the built-in policy and opens the public Studio mount. Neither meets the existing privileged-document checks. A rollout needs a verified policy pair, an admitted Studio document with the edge marker, the server endpoints below, and a Studio feature flag. Keep the selector hidden unless the flag is on and the authorized host advertises the feature.

## Document contract

Only a host-created, isolated Studio main frame can receive the document channel. The existing policy ceiling currently admits only the Studio origin at `apps.open-design.ai`. The local agent narrows it to home, `/agent` and `/agent/<id>`. Cached documents, service-worker responses, same-origin subframes, unmarked responses and stale generations cannot invoke it. The main process checks the session and workspace on both the document and API mounts.

After the `od-local-agent-v1-ready` window message, check `window.odLocalAgentV1`. Calls resolve to `{ok:true,data}` or `{ok:false,error?}`. The host requires native consent per turn. Treat page events as display data only.

```ts
const host = window.odLocalAgentV1
const info = await host?.invoke("host.info", {})
if (info?.ok && info.data.features.includes("localAgent.v1")) {
  const unsubscribe = host.subscribe(onLocalEvent)
  const result = await host.invoke("localAgent.v1.start", {
    chatId, requestId, prompt, model, reasoning, attachments,
  })
  // Keep the turn ID with the chat. Unsubscribe on component teardown.
}
```

- `subscribe` receives `{turnId, seq, event}`. The same data is delivered as the detail of an `od-local-agent-v1-event` window message. Use one delivery method. Deduplicate by turn ID and sequence.
- After reload, subscribe first, read the persisted conversation and call `localAgent.v1.replay` with `{chatId,turnId,afterSeq}`. Merge by sequence. The reply includes `ackSeq`, up to eight events and a pending approval or null. Repeat for full batches and refetch the conversation on a gap. Only a live turn owned by this account, workspace, profile and hydration can be controlled.
- `localAgent.v1.approve` takes `{chatId,turnId,approvalId,allow}`. Approval IDs are single-use. A positive reply requires a second native confirmation. Unanswered prompts expire after 60 seconds. Local shell tools and writable host workspaces are disabled.
- `localAgent.v1.stop` takes `{chatId,turnId}`. Account transitions, cookie changes and confirmed quit also stop the process. Reloading or closing one of several windows detaches the document only.
- The draft admits one foreground turn per app. It coalesces message deltas, caps individual events at 64 KiB and limits delivery to 60 events per second. The in-memory retry queue holds at most 4096 unacknowledged events or 4 MiB. Another 256 acknowledged events or 1 MiB cover reload races. Overflow ends the turn. No local transcript survives process death.

## Server dependencies

The client uses the authenticated Studio session to POST to `/studio/cloud-api/super-agent/chats/<chatId>/local-turns` with `{requestId,engine:"codex"}`. The service must bind the reservation to the account, workspace and chat, deduplicate the request ID, and exclude simultaneous turns. Supply `turnId`, `instructions`, `skills`, `context` and `mcp:{url,token,expiresAt}`. The desktop starts a fresh ephemeral thread, so include required conversation history in context. Attachments are cloud references only.

The client posts to the following suffixes under the reservation URL plus `/<turnId>`.

| Suffix | Request | Reply |
| --- | --- | --- |
| `/events` | `{events:[{turnId,seq,event}]}` | `{ackSeq}` for the contiguous saved prefix, starting at 1 |
| `/renew` | `{}` | `{mcp:{url,token,expiresAt}}` |
| `/finish` | `{status,threadId?,error?}` | Successful HTTP status for completed, failed or stopped |

Use the Studio MCP endpoint on the authenticated service or the public Studio mount. MCP must support stateless JSON-RPC initialization, tool listing and calls using a short-lived bearer credential. It must authorize every call for the issuing user, workspace, chat and turn. Invalidate the credential on finish, logout and lease expiry. A process crash, lost reservation response or sustained network outage can prevent delivery of finish. Expire abandoned turns server-side. Local model execution uses the user's Codex quota. Studio media charges stay with the service.

## Implementation and verification

The desktop driver uses the existing trusted CLI resolver. It creates a private temporary home and links the Codex login file without reading its contents. The CLI opens the link. There is no fallback to copying credentials or loading user configuration. Keychain-only logins and installations without file symlink permission need separate validation. The driver receives dynamic tools and instructions. Only the desktop HTTP layer handles the MCP credential. There is no downloaded code, installation command, remote dispatch stream or bridge registration.

The event vocabulary follows [OpenGame's shared types](https://github.com/nexu-io/opengame/blob/0c80728a1c/shared/agent-runtimes.ts) and the Codex app-server mapping in [its reference worker](https://github.com/nexu-io/opengame/blob/0c80728a1c/gateway/agent-bridge.ts). This is an independent implementation. To sync, compare those types and the app-server schema against `codex-turns.ts`, then run the contract tests and the loopback smoke. No T3 Code source is vendored.

Run from the repository root with Node 26 and the pinned pnpm. The smoke needs macOS, a graphical session, OpenSSL and a trusted local Codex installation.

```sh
corepack pnpm typecheck
node --test apps/desktop/tests/local-agent.test.ts
CODEX_HOME=$(mktemp -d)/isolated corepack pnpm --filter @open-design/desktop-shell exec electron tests/codex-smoke.ts
```

The smoke uses the development shell bootstrap, account windows, real Chromium document loading, ephemeral test policy signatures, native dialog fixtures, a synthetic Codex login and loopback Studio, MCP and model services. It verifies a tool call across reload, matching page and server events, a diagnostics export, completion, explicit stop and both child exits. It does not exercise a production login, paid model, signing or an installer.
