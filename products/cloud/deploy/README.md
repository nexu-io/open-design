# Docker deployment

Run OpenMotion in a container on the machine you work on. The image is built
from this checkout and contains Node.js, Chromium, FFmpeg/ffprobe and CJK fonts,
so the host needs only Docker.

This is a local deployment: the Studio is opened from the same machine at
`http://127.0.0.1:4173`. Access from another machine is not supported yet.

## Start

Export `OPENGAME_NPM_REGISTRY` with the cloud maintainer's credential-free HTTPS registry URL before building. Compose supplies it during dependency installation. See the [build prerequisites](services.md#prerequisites).

```bash
cd deploy
cp .env.example .env
docker compose build
docker compose up -d
```

Open `http://127.0.0.1:4173`.

Projects, exports and settings are stored in the `openmotion_data` volume,
mounted at `/data` (`APP_DATA_DIR`); the OpenDesign account sign-in stays in the
same volume under `/data/account` (`APP_ACCOUNT_DIR`). `docker compose down` keeps the volume;
`docker compose down -v` deletes it together with every project in it.

## Connect an Agent

Install the primary OpenMotion Skill in your host Agent using the standard
[Quick Start](../README.md#quick-start) command:

```sh
npx skills add nexu-io/openmotion --skill openmotion
```

This installs Agent guidance. Reuse the running container for the application;
do not install a second runtime on the host. Complete the Skill's onboarding in
the current Agent after its actual MCP connection is verified.

The MCP server is a stdio process. Start it inside the running container so it
shares the Studio's data directory and service:

The Studio's **MCP · Connect Agent** page detects this Compose deployment.
Its copied commands and downloaded configurations run `docker exec` from the
host, preserving the container's workspace and runtime. Use those instructions
for Codex, Claude Code, DeepSeek Harness or another stdio client; do not run
container paths such as `/app/mcp.ts` directly on the host. The Agent setup
instruction and Connection guide also retain this Docker installation.

```json
{
  "mcpServers": {
    "openmotion": {
      "command": "docker",
      "args": ["exec", "-i", "openmotion", "node", "--experimental-strip-types", "mcp.ts"]
    }
  }
}
```

Paths passed to MCP tools are container paths. To import local media with
`openmotion_import_assets`, mount the folder into the container and pass the
mounted path.

Compose sets `APP_CONTAINER_NAME=openmotion` to match `container_name`.
If you rename the container, update both values so the generated host commands
enter the right container. When running the image without Compose, set
`APP_CONTAINER_NAME` to the actual container name to enable these commands.

## Settings

Application settings use the `APP_` prefix.

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPENMOTION_PORT` | `4173` | Port on the host's `127.0.0.1` and inside the container. Both sides use the same value so returned URLs open on the host. |
| `OPENMOTION_MEM_LIMIT` | `4g` | Container memory limit. Rendering runs Chromium and FFmpeg. |
| `OPENDESIGN_ALLOW_UNSANDBOXED_EXPORT` | `0` | Keep the Chromium sandbox enabled for Design Studio visual export. Only a local Linux deployment honors an explicit `1` and logs a warning at startup. Cloud and hybrid deployments ignore this opt-out and keep serving requests. |
| `DO_NOT_TRACK` | empty | Set to `1` to disable analytics. |

## How access is restricted

The container sets `APP_BIND_HOST=0.0.0.0` so Docker can publish the port,
and Compose publishes it on the host's `127.0.0.1` only. That loopback
publication is what keeps other machines out. Keep it: do not change the
`ports` entry to another interface or to `0.0.0.0`.

The server also rejects requests whose `Host` header is not `localhost`,
`127.0.0.1` or `[::1]`, and writes that do not come from its own origin. These
checks protect a browser on this machine from other websites. They are not
authentication: a client that is not a browser can send any `Host` and `Origin`,
and the Studio has no sign-in.

`APP_BIND_HOST` accepts `127.0.0.1` (default), `0.0.0.0` and `::`. A specific
interface address is rejected, because the readiness probe and the URLs returned
to Agents use `127.0.0.1`.

## Chromium sandbox

Both Compose files run the server as the image's non-root user, drop all Linux
capabilities, and set `no-new-privileges`. They load the adjacent
[`chromium-seccomp.json`](chromium-seccomp.json) to let Chromium create user,
PID and network namespaces and restrict the zygote's root directory. Keep the
profile beside the Compose files when moving a deployment.

The profile uses the [Docker Engine 29.8.2 default profile](https://github.com/moby/moby/blob/docker-v29.8.2/vendor/github.com/moby/profiles/seccomp/default.json)
under the [Apache 2.0 license](chromium-seccomp.LICENSE). The added rules cover
the namespace combinations used by Chromium's `clone`, the user namespace
probe via `unshare`, and `chroot`, which still requires a kernel capability
check. When updating the base profile, keep the namespace allowances scoped
and run the Compose sandbox smoke test against the replacement.

Design Studio visual export (PDF, PNG, PPTX), comment previews, and game
playtests verify the browser's Linux sandbox before opening project content. The host kernel and
its security policies must allow unprivileged user namespaces. If the browser
cannot launch or the sandbox check fails, visual export returns `503 UNSUPPORTED`
and playtest returns `GAME_BROWSER_LAUNCH_FAILED` with a diagnostic. Other
server requests and non-visual design exports remain available. Check the
profile and use a Docker host whose security policy supports the sandbox.

- The legacy opt-out applies only to local Linux visual exports. With the
  opt-out enabled, a browser compromise can reach the same persistent
  `/data` volume and container resources as the server. Use only trusted
  projects. Replace any `1` copied from an older example environment with
  `0` to restore the sandbox requirement.

## Known limits

- Linux is not a pinned native runtime target; the image uses Debian's Chromium
  and FFmpeg instead of the versions in `scripts/runtime-lock.json`.

## Cloud deployment (`docker-compose.cloud.yml`)

To deploy OpenMotion as a cloud or team control plane behind a TLS reverse proxy:

1. Set `APP_PUBLIC_ORIGIN` (and optional `APP_ALLOWED_HOSTS`) in `deploy/.env`.
2. Start with `docker compose -f docker-compose.cloud.yml up -d`.
3. Generate scoped Streamable HTTP MCP tokens (`om_mcp_*`) in **Settings -> Local Agents -> Runtimes & Cloud Bridge** for remote Agents, or generate bridge tokens (`om_brg_*`) so macOS, Windows, and Linux workstations connect local Agents outbound over SSE.

The [optional API and worker stack](services.md) has its own Compose file and environment examples.

## Scoped trailer recording (optional, requires security approval)

The default is `legacy`. In `drain` and `scoped`, omitting `TRAILER_BROKER_PORT`
preserves the existing recording route on the main API port. **Set the port on
every API replica before enabling scoped jobs.** ConfigMap keys alone do not
populate the Deployments' explicit environment lists.

### Private route and access

1. Set `TRAILER_BROKER_PORT` on the API to an unused TCP port (1–65535) distinct
   from `PORT` and the proxy port. In `drain` and `scoped`, the API binds HTTP on
   `127.0.0.1` only, before opening the main listener. IPv6 `::1` is unsupported.
   Use the numeric IPv4 address for the upstream. A bind error logs the address
   and fails startup. The main router rejects the recording path. Health probes
   and `/metrics` stay on the main port. Other processes in the pod can connect
   to loopback but still need a valid delivery lease and task scope. Use only
   trusted containers and keep `hostNetwork` disabled.
2. Run an HTTPS proxy in the API pod. For example, bind the proxy to
   `0.0.0.0:8443` in the pod network namespace and give it a dedicated ClusterIP
   Service with TCP `port: 443` and `targetPort: 8443`. Match the API Service's
   selectors (`app.kubernetes.io/name: openmotion-api` and
   `app.kubernetes.io/component: api` in the example manifests) plus a
   pod-template label such as `trailer-proxy: enabled` present only on
   revisions running both listeners and the proxy. Keep
   `publishNotReadyAddresses` false. Never expose the loopback port through
   a Service, host port or public route.
3. Forward only POST requests to the four exact paths
   `/internal/trailer-recording/{claim,read,submit,fail}` on
   `127.0.0.1:$TRAILER_BROKER_PORT`. Reject other paths and methods. Keep
   ordinary traffic on its existing route and block the prefix at public
   ingress as well. Preserve Authorization, X-* headers, Content-Length and
   binary bodies. Exclude credentials, request bodies and recording headers
   from logs. Allow at least **256 MiB** per private submit, budget memory for
   concurrent uploads and account for the worker's 120-second request timeout.
   Keep the public upload limit unchanged.
4. Restrict ingress on the proxy **pod port** to render workers. Allow their
   egress to the private Service in addition to existing destinations. Check
   whether the network plugin evaluates egress before or after Service address
   translation and apply the matching destination and port. Verify both
   directions, including denial from other workloads. Keep storage permissions
   unchanged. Set `TRAILER_BROKER_ORIGIN` on worker-render to the canonical
   HTTPS origin without a path or trailing slash. Do not redirect requests.

### Certificates and readiness

- Use a certificate whose SAN covers the private DNS name. Mount the private
  key only in the proxy. Monitor the served chain on each replica. Alert the
  platform on-call at 30 days to expiry and page the platform and rendering
  on-calls at 7 days. For CA changes, distribute overlapping trust to all
  render workers before rotating the leaf. Reload each proxy and verify the
  new serial, expiry, hostname and chain from a render worker using its actual
  trust store and the Service DNS name for SNI against each endpoint. Verify
  a scoped recording through the Service before retiring the old trust.
- In `drain` and `scoped`, have a proxy readiness probe check both the TLS
  handshake and the local HTTP upstream. An unauthenticated POST to the
  upstream claim path must return 403 with `Cache-Control: no-store`. Verify
  that the proxy forwards the same probe and response. A TCP connection alone
  cannot confirm the handler is mounted. Keep the API readiness probe on its
  normal port. Fail readiness if either leg fails and confirm the pod leaves
  the ready Service endpoints before sending more traffic. Kubernetes pod
  readiness affects both Services, so retain healthy replicas during rollout.
- In `legacy` the private listener is absent by design. Omit the private
  Service label and proxy probe, or skip the private checks by mode if the
  sidecar remains installed. Keep normal API readiness active.

### Rollout and rollback

Roll out compatible workers first, then all API pods with the port, proxy and
`drain` mode. This accepts outstanding scoped requests while issuing legacy
jobs. Verify private DNS, TLS, upload limits, proxy readiness and main-port
denial on every replica before switching to `scoped`. Exclude old replicas
from private routing. When replacing a pod, remove it from service and let
the proxy finish outstanding uploads before signaling the API. Both API
listeners stop accepting connections together on SIGTERM or SIGINT. The main
listener retains its 5-second drain window. The private listener allows up to
120 seconds for active requests. Set the pod termination grace period to cover
proxy draining plus the API's 150-second shutdown budget in this mode.

To roll back, retain the private port and proxy and switch all API replicas
to `drain`. Start a **35-minute** deadline when the last scoped producer stops.
This allows for the 30-minute delivery lifetime, a 120-second request and
reconciliation. Require all of the following for two continuous minutes.

- BullMQ `render-export` events show no new `game_trailer_scoped` additions.
  Filter by job name and check for zero waiting, prioritized, delayed, paused,
  waiting-children and active jobs, including stalled jobs awaiting recovery.
- Proxy metrics on every replica show no in-flight recording requests,
  including buffered submits. Check worker completions and failures against
  the PostgreSQL `jobs` journal by workspace and run ID. For `kind=game_trailer`,
  inspect `input_payload.trailerStage.phase`. Account for every scoped run.
  No live run may remain in `staging`, `issued`, `claimed` or `submitting`.
  Reconcile missing enqueue or submit acknowledgements against the queue and
  journal. Require a committed transition out of recording or a confirmed
  terminal outcome for each run, even if a worker lost its response.

If evidence is missing or the deadline expires with work outstanding, stay in
`drain`, preserve access and alert the rendering on-call to reconcile the
remaining runs. Do not purge jobs or replay uploads. Once the checks pass,
restore `legacy` on all replicas before removing the private route, network
grants and port setting. Removing only the port in `drain` or `scoped` would
restore the recording route on the main listener.
