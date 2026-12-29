# Step 6b · Legacy page rollout

Keep the control at **0** until the [Test rehearsal](apps-page-test.md) passes, step 6 makes every destination available to ordinary visitors, and the owner and company approve the specific production action. Each production read, write, verification and rollback needs authorization. Never change the gateway weight to control this rollout. Leave preview traffic alone.

## Routing contract

Game handles both legacy paths after dedicated handlers and static file selection. The separate Super Agent alias uses the same decision. The direct `Host` must be exactly `apps.open-design.ai`. When present, `X-Forwarded-Host` must have that same single value. Explicit ports including `:443`, empty headers, lists and alternate spellings stay on the old host. The destination is fixed to the public Studio origin and prefix in [legacy-page-navigation.ts](../../src/entrypoints/legacy-page-navigation.ts). Require OIDC, trusted passthrough, working handoff and canonical routes from #1418. A forwarded host or user header cannot enable this route. Missing or conflicting navigation metadata, protocols, desktop signals, billing returns, credentials, ambiguous paths and non-pages stay local.

Check every decoded query name before building the destination. Code, ticket and token parameters stay local, including empty, repeated, encoded, mixed-case, camel-case and separator variants such as `authorization_code`, `authCode`, `ticket`, `token` and `access-token`. Keep ambiguous names with residual percent escapes local. Never include their values in metrics, logs or evidence.

For eligible GETs the server reads the existing session once. The [decision](../../src/entrypoints/legacy-page-rollout.ts) uses the verified user ID across sessions. A guest first receives a random seven-day host-only cookie on the old page. An unconfirmed guest stays there during partial rollout. At 100% the first eligible guest request intentionally redirects without a bucket or cookie. A failed session check always stays local, including at 100%. It leaves the document auth hint unknown so the existing client can check the account. It issues no guest marker, skips authenticated editor preloads and leaves the login probe intact. Other read failures preserve a verified session and its preloads. Signing in or switching accounts can move a browser once. Changing paths, replicas, time or revision does not affect membership. Percentages describe identities, so the request mix can differ.

## Controlled operation

Use the existing command Redis **primary** and a single isolated key per environment, `om:rollout:apps-pages:v1`. Verify isolation, primary routing, capacity, persistence, failover consistency and a scoped change identity with audit logging beforehand. No public control route exists. The application only reads this key. Each migration lookup has its own 75 ms deadline covering the complete browser session resolution, the control read or the auxiliary desktop marker read. The three sequential waits can total 225 ms, excluding scheduling and page work. A timeout ends the wait. The underlying operation may settle later, but its result cannot trigger a redirect or change a subsequent decision. Unrelated documents retain their existing session probe. A missing, malformed or unavailable value keeps traffic local. Do not expire, delete, restore an older snapshot of, or manually edit this key.

1. Record the approved environment, operator, verifier, image digest, Git revision, previous value, expected revision, requested percentage, justification and rollback authorization. Check both delivery paths and the actual rule weights independently.
2. Read the single key from the primary. Supply its exact value, or `absent` for first initialization, as the first argument to [the atomic Lua operation](apps-page-rollout.lua). Supply the desired decimal percentage as the second. The script takes exactly one key. Run through the approved internal Redis change tool. Grant only the required single-key operation. Never put connection details in shell history or evidence.
3. Initialization only permits zero. Every successful change increments the revision, including a downgrade. For example, `absent` and `0` produce `v1:1:0`. That value and `5` produce `v1:2:5`. Reusing `v1:1:0` must fail. On a race or uncertain acknowledgement, reconcile against the primary and audit trail before taking any further action.
4. Read back the value, record UTC acknowledgement time, and run approved probes against each replica over B and C. Compare the last observed revision with the readback after fresh probes. Start observation only after agreement. Record concurrent changes to code, routing, cache and actual weights.

| Cumulative percent | Minimum observation | Focus |
| --- | --- | --- |
| 0 | 30 min baseline | Both sides reachable, telemetry and rollback ready |
| 5 | 15 min | Repeat navigation, B/C parity, holdouts |
| 20 | 20 min | Handoff, guest, switch, logout and desktop |
| 50 | 30 min | Deep links, attribution, streams, uploads and billing |
| 100 | 30 min | All eligible journeys and protocol negatives |

## Readback and rollback

Use the restricted metrics scrape. Group five-minute counter increases by instance, image and page family. Keep revision and rule weights on the change timeline. Never record IDs, tokens, bucket inputs, cookie values, raw URLs or queries.

- `opengame_apps_navigation_total{decision="redirect"}` counts migration decisions. Compare by `percent` and `page`. Alert on `control_error`, `session_error`, unexpected `unset`, read failures in `opengame_apps_navigation_read_errors_total` and disagreement in `opengame_apps_rollout_revision`. Zero revision means no confirmed value. An idle replica needs a fresh probe.
- Alert on `sum by (source, reason) (increase(opengame_apps_navigation_read_errors_total[5m])) > 0`. The only sources are `session`, `control` and `desktop`. The reasons are `timeout` and `error`. Hold advancement, check the affected dependency and instance, and confirm legacy responses through both ingress paths. Treat unexpected redirects as an immediate rollback condition. Use aggregate metrics only.
- `opengame_rollout_documents_total` counts legacy holdout responses and trusted Studio document responses by site, page family and status. Separate 200, 304, native redirects, 4xx and 5xx. This covers responses built by the document handler. OD must supply edge, gateway, B/C attribution, upstream failures, cache, latency, loop and real arrival evidence. The Studio counts include direct visits. Use approved linked synthetic journeys where attribution is unavailable.
- Compare page error rates against matching baselines, excluding known invalid traffic and expected denials. Suggested limits are increases below 1 percentage point for 4xx and 0.5 for 5xx, with at least 200 pages per active group per step. Require the account team to reconcile at least 20 matured issuance samples, including timeouts after 60 seconds, same-account success at least 99% and a drop of at most one point. Check payment and protocol journeys independently. Missing samples, attribution gaps or a single bad window warrant holding the current step.
- For two consecutive bad windows or failed handoff criteria, use the authorized operation to return to the last passing step. For a loop, account mix-up, payment failure, protocol redirect, broken desktop or critical alarm, invoke the approved rollback to **0** immediately. Verify the new revision and old responses across replicas and regions. If writes fail while reads remain positive, escalate for the separately approved default-off deployment. Preserve Studio, callbacks and in-flight payments and sign-ins. Never redirect Studio back to apps.

### Measuring handoff completion

Count the issued events for a UTC minute only after the end of that minute plus 60 seconds. Use at least 20 issued codes. For the same issuedMinute, count signed_in and verified already_signed_in completions with 0 <= elapsedMs < 60000. Divide by the issued count. Missing and late completions count as failures. Exclude no_session_already_signed_in and events without an issuance cohort. Require at least 99% success and a drop of at most one percentage point from baseline. Do not log account identifiers, return URLs or authorization codes.
