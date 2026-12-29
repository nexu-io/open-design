# Studio local agent turns

This desktop draft is disabled by default. A Studio conversation can use the installed Codex app-server and its existing login. OpenDesign manages a turn and relays its events and Studio tools. The service owns the project, cloud sandbox, media charges, artifact records and conversation. There is no registration daemon, downloaded worker, local project checkout or desktop preview browser.

## Admission and rollout

Only macOS arm64 is admitted in this draft. The distribution manifest must explicitly set `localAgentEnabled` to true. The shipping manifest omits it. The document also needs verified policy envelopes, an eligible origin and path, the network response marker, an active account, a matching Studio session and workspace, and a live host-created main frame. Every call passes through the existing capability authorization and quota checks. Safe mode, stale navigations, service workers, cached responses and same-origin subframes prevent access. A start consumes one recent trusted click or key action in the focused document. There is no native start or permission dialog.

The current public Studio mount fails the privileged-document ceiling. Existing work on [signed task policy](https://github.com/nexu-io/open-design/pull/10216) and [Studio shell declarations](https://github.com/nexu-io/opengame/pull/2029) does not by itself authorize local execution. The rollout requires a reviewed eligible document, verified edge marker, signed policy, distribution opt-in and [Studio local turn service and selector](https://github.com/nexu-io/opengame/pull/2058). Keep the server flag off until these interoperate.

Document provenance and a gesture cannot prove that an admitted remote page sent the user's intended prompt. A compromised page could still direct cloud writes or spending. Isolate Studio's privileged origin, enforce CSP and Trusted Types, bind reviewed inputs to a local composer or verified request digest, and support rapid policy revocation. The cloud must enforce scoped project access and idempotency independently.

## Studio contract

After the `od-local-agent-v1-ready` window message, check `window.odLocalAgentV1`. Calls resolve to `{ok:true,data}` or `{ok:false,error?}`. Advertise the selector only when the Studio flag is enabled and the authorized host lists a usable agent. Never switch to a hosted model on failure.

```ts
const host = window.odLocalAgentV1
const info = await host?.invoke("host.info", {})
if (info?.ok && info.data.features.includes("localAgent.v1") && info.data.localAgents.length) {
  const unsubscribe = host.subscribe(onLocalEvent)
  // Run from the user's send action with the selected engine and model.
  const result = await host.invoke("localAgent.v1.start", {
    chatId, requestId, engine, prompt, model, reasoning, attachments,
  })
}
```

- The host registers Codex and Claude Code. Antigravity remains unavailable because the ACP sandbox switch does not guarantee that all local shell and file tools are disabled.
- Discovery returns a random installation UUID as `deviceId`, a generated `deviceName` and `localAgentIssues` for missing, signed-out, incompatible or unreachable drivers. No hardware or host names are collected. A clean installation creates a new ID. Replacing the application while retaining its data preserves the ID. The server must bind the initial engine and device to the chat and reject different devices or engines. A device ID alone is no proof of possession. Changing models within the same engine remains possible.
- `subscribe` receives `{turnId,seq,event}`. After reload, subscribe first, read the persisted conversation and call `localAgent.v1.replay` with `{chatId,turnId,afterSeq}`. Merge by sequence. The response includes `ackSeq` and up to eight events. Repeat for full batches and refetch on a gap.
- `localAgent.v1.stop` takes `{chatId,turnId}`. Only a matching live owner can control the turn. Account changes, session cookie changes and confirmed quit stop the process. Reload or window detachment leaves the turn in main. Cancelling quit preserves the bridge and its subscriptions.
- The host revokes the turn when Studio requests logout or a workspace switch, even if the request later fails. Before using saved credentials it rechecks the active account and workspace through the original browser partition. Revocation cancels in-flight requests and prevents retries, event delivery and finalization. The server must expire the abandoned lease.
- While a turn runs the shell requests sleep prevention. Explicit suspension and quit interrupt it and release the blocker. A failed save or lease renewal stops execution. A disconnected host may need server-side lease expiry to finalize the chat. Provider failures use a short engine-specific code such as `CODEX_QUOTA_EXCEEDED` and an optional ISO reset time. Do not display raw provider errors or automatically reroute to a paid model.
- One active turn per app. A reserved chat returns `CONFLICT`. A different local chat already running in this app returns `LOCAL_AGENT_BUSY`. Studio should explain that another local conversation is running. The host coalesces deltas, limits events to 64 KiB each and 60 per second, retains up to 4096 pending events or 4 MiB and a 256-event or 1 MiB overlap for replay. It retries transient delivery failures briefly. An abandoned lease must expire on the server.

After deleting a conversation, call `localAgent.v1.forget` with `{chatId}`. The host stops that turn and retires only its private directory. A new authorized document reconciles local records for that account and workspace against the Studio conversation endpoint. Only an explicit not-found response triggers removal. Offline failures defer reconciliation. Explicit session cookie removal retires the account's local directories. No operation traverses the user's own CLI session directories.

Previews must use an isolated origin. A sandboxed preview with scripts and same-origin access to the Studio main page could otherwise act through its parent. The host keeps rejecting same-origin and `about:` subframes. On document revocation, reopen a trusted document and replay or fetch the saved conversation. The host will not resume sending to a revoked document.

## Cloud contract under test

POST to `/studio/cloud-api/super-agent/chats/<chatId>/local-turns` with `{attemptId,deviceId,deviceName,requestId,engine,prompt,model?,reasoning?,attachments?}`. The desktop generates an opaque attempt ID in memory. Only a lost reservation response may reuse it. Other instances, restarts and changed inputs must conflict. The expected grant has `turnId`, fixed `instructions`, bundled `skills`, user-side `context`, a pre-turn `historyCursor` and `mcp:{url,token,expiresAt}`. See the request example in [local-cloud.test.ts](tests/local-cloud.test.ts).

| Suffix under the turn | Body | Reply |
| --- | --- | --- |
| `/events` | `{attemptId,events:[{turnId,seq,event}]}` | `{ackSeq}` for the contiguous saved prefix |
| `/renew` | `{attemptId}` | `{mcp:{url,token,expiresAt}}` |
| `/finish` | `{attemptId,status,localFilesChanged,error?}` | Final `historyCursor` |

Only the main process holds Studio session and MCP credentials. It relays JSON-RPC through fixed HTTPS endpoints without redirects. Each MCP tool call can wait 330 seconds and is never blindly retried. The server owns durable call IDs, polling, idempotent sandbox execution and shutdown. The dynamic catalog carries project, media and verification tools. The desktop exposes cloud `bash`, `read`, `write`, `edit`, `prototype_verify`, `list_skills` and `read_skill` as `studio_sandbox_*` and maps them back only when calling Studio. Images and structured tool errors are returned to the agent. Only the service can associate successful writes with a conversation or report unsaved local changes.

## Codex boundary

The shell resolves a trusted installed program using known system and version manager locations independently of terminal PATH. It uses stdio. Codex CLI 0.177.3 was exercised on macOS arm64. Newer stable versions may run if the probe and policy checks succeed. Older versions require an upgrade. Chromium resolves the system proxy for Studio and ChatGPT. Direct, HTTP and HTTPS routes are supported. SOCKS and authenticated proxy setups need separate handling. A fresh private HOME and CODEX_HOME isolate user configuration, plugins, hooks, skills, MCP and AGENTS.md. A temporary file symlink lets the official CLI open the existing login without reading or copying it in desktop code. That CLI [resolves the link before replacing the login](https://github.com/openai/codex/blob/rust-v0.177.3/codex-rs/login/src/auth/storage.rs#L274-L294). Concurrent refresh requests by separate CLI processes remain possible. Keychain-only login and systems that cannot create symlinks are unsupported.

The host supplies an empty account/workspace/chat-specific working directory, disables local command tools and environment selection, uses a read-only sandbox with network disabled and approval policy `never`, and refuses unexpected interactions. The model receives untrusted history and attachment names as user content. Project operations and browser automation must run in the cloud. These restrictions apply to the model's tool surface. They do not confine the trusted CLI process itself at the OS level. It must access login and session storage. Verify signed macOS permissions, Windows process tree cleanup and filesystem support before shipping.

Only this chat's isolated Codex sessions persist. The local reference is keyed by engine and owner and saved after a successful finish. Resume requires matching tool catalog and cloud cursor. On missing state, newer cloud history or an expired session, start with cloud reference history. The local thread ID never goes to Studio.

The driver is independently implemented. Compare [OpenGame events](https://github.com/nexu-io/opengame/blob/0c80728a1c/shared/agent-runtimes.ts), the installed Codex app-server protocol and the [Studio service](https://github.com/nexu-io/opengame/pull/2058) when updating the adapter. No T3 Code source is vendored.

## Verification

Use Node 26 and the pinned pnpm. The Electron fixture needs a graphical macOS session, OpenSSL and a trusted local CLI.

```sh
corepack pnpm typecheck
node apps/desktop/tests/codex-crash-smoke.ts
node --test apps/desktop/tests/local-agent.test.ts apps/desktop/tests/local-cloud.test.ts apps/desktop/tests/local-view.test.ts packaging/internal/symbols.test.mjs
CODEX_HOME=$(mktemp -d)/isolated corepack pnpm --filter @open-design/desktop-shell exec electron tests/codex-smoke.ts
```

The crash fixture kills a disposable host during a loopback model request and checks that Codex exits when its stdio closes. No stale PID is trusted on restart. The test uses a synthetic login and records no provider messages.

Add `--slow-tool` to hold the loopback sandbox call for 301 seconds. The synthetic run uses disposable policy signatures, login, Studio, model and MCP services. It checks denied local calls, remote tool dispatch, reload, renewal, diagnostics, matching events, resume and explicit stop. A separate `--live-codex <model>` run uses the existing ChatGPT login and consumes model quota. Its Studio and Motion MCP are still loopback fixtures. It requires a real tool write and readback. Neither fixture proves cloud interoperability or verifies a shipped package.

## Claude Code

The host looks in trusted installation locations, independently of the terminal PATH. The replay baseline is Claude Code 2.1.259. Upgrade older builds before use. Newer versions can run if their reported capabilities pass the same checks. A live Claude installation has not been verified. Windows discovery, process-tree cleanup, proxy settings and sign-in remain unverified.

The driver uses Chromium's system proxy selection for the Anthropic API and bypasses the proxy for loopback MCP. Network, login, model and subscription failures terminate the turn without switching providers. When a subscription limit includes a reset time, the host reports it with the failure.

The CLI runs stream-json in restricted mode with an empty built-in tool list, no user setting sources, and a per-turn Studio MCP server. It rejects unexpected tools, plugins and memory paths. The CLI continues to own authentication and native session storage. This relies on Claude Code enforcing its flags and does not sandbox the entire program at the OS level.

Run `node --test apps/desktop/tests/claude-turns.test.ts packages/desktop-adapters/tests/claude-cli.real.test.ts` after building. For a signed-in CLI, `corepack pnpm --filter @open-design/desktop-shell exec electron tests/claude-smoke.ts` consumes model quota to check local access denial, a loopback tool call, resume and stop. Add `--slow-tool` to hold the response for 301 seconds.

The smoke prints numeric usage per stage when reported by the CLI. Input includes cache reads and writes. Context counts cover the system prompt and tool descriptions when the CLI answers the context query. Subscription deltas require two observations in the same window and may include concurrent account activity. Missing measurements are omitted.
