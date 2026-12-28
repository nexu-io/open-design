# Desktop stability reporting

Both OS packages share an application name across channels. The packaging
step selects one input and writes the channel alongside the approved public
ingest address in the staged app before signing.

| Protected packaging step | Input scoped to the build process | Channel |
| --- | --- | --- |
| Beta signing jobs, “Package the selected architecture” on the publish ref | `OD_BETA_DESKTOP_SENTRY_DSN` | beta |
| Isolated test build of the same architecture, before signing | `OD_TEST_DESKTOP_SENTRY_DSN` | test |

The release operator supplies the corresponding **public ingest address**
through the protected build environment only. Use distinct client keys with
a receiver-side ceiling of 10 items per hour per key. The local rolling cap
applies per channel and profile. It cannot enforce a shared provider quota.
The ingest address is recoverable from the delivered client. Never pass an
API token, signing credential or upload credential to this step. Keep the
input out of command arguments, logs, repository files and build summaries.

Current workflows supply neither value. Leave PR builds and ordinary signing
rehearsals unconfigured. Enabling a protected step requires separate release
approval. There is no runtime override or fallback between channels.
Missing or invalid inputs leave the menu item, worker and transport disabled.
Rebuild without the input to disable that channel.

## Reading the results

All four logs share the existing opt-in journal, transport and daily budget.
Count distinct event IDs. A terminal envelope spends two items for its
session and log. The rolling hourly cap delays queued items until capacity
returns. They can still expire or be evicted by queue or daily limits. The same version, target version and update outcome are
admitted once per UTC day.

* `desktop_launch_finished` requires the first window to be shown and loaded.
* `desktop_session_ended` distinguishes clean exit, confirmed crash and
  interruption of a running session.
* `desktop_download_finished` measures admitted update packages. Success
  requires verified bytes and a synced, closed file. Manifest checks,
  ordinary user downloads and ineligible releases are excluded.
* `desktop_upgrade_finished` records success only when the first subsequent
  reporting-capable start within 24 hours runs the handed-off version. An unchanged version
  means failure and an unrelated version means `different`. A missing or
  expired handoff supplies no result. Revocation removes it.

Only `success` and `failure` belong in update success rates. Keep `later`,
`cancelled`, `offline` and `different` separate. An unreachable update
service can yield an offline result while reporting remains reachable.
HTTP refusals and server errors count as failures. A reporting disconnect
or receiver timeout discards pending records and can cause missing samples.
