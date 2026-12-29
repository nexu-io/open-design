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

The tracked deployment defaults to `TRAILER_RECORDING_MODE=legacy`. The public
16m ingress and the render sandbox's egress rules cannot support scoped recording.
Before enabling it, obtain security approval and complete these steps in the deployment overlay.

1. Expose only POST `/internal/trailer-recording/{claim,read,submit,fail}` on a
   private HTTPS listener backed by the API. Block this prefix on public catch-all
   routes, including the tracked API ingress. Use a trusted certificate, no redirects,
   and preserve Authorization, X-* headers and Content-Length. Never log bearer tokens.
2. Allow worker-render egress only to that private listener on TCP 443 in addition
   to the existing rules. Restrict the listener to render workers and permit its
   controller to reach the API. Verify DNS, TLS and both policy directions.
   Do not open general internet egress.
3. Permit at least **256 MiB** on the private submit path at every proxy
   (three 64 MiB clips plus a 64 MiB cover in one binary request). Size API memory
   for concurrent uploads. Keep the public limit unchanged.
4. Map `TRAILER_BROKER_ORIGIN` into the worker-render Deployment as a canonical
   origin such as `https://trailers.internal.example.com` without a path or trailing
   slash. Map `TRAILER_RECORDING_MODE` into the API Deployment. The manifests
   use explicit env entries, so ConfigMap keys alone have no effect.
   Roll out workers first, then all APIs in `drain` (serve existing scoped requests,
   enqueue legacy jobs). Verify private connectivity, upload limits and public
   denial before switching APIs to `scoped`. To roll back, return to `drain`
   until scoped jobs finish before restoring `legacy` and removing private access.
