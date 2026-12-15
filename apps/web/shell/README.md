# OpenDesign platform sub-app (integration branch)

The standalone Next.js application and its daemon/CLI continue to be the source
of truth for OpenDesign. This adapter is an additional web delivery mode, not a
new backend and not a replacement for the desktop application.

## Boundaries

- Product id: `design`. The platform manifest exposes `./App` with mount
  contract version 1. The host imports a small ES module; the module does not
  import shell implementation code.
- The existing client application is still React 18, light-only, with
  document-wide CSS, portals and native browser facilities. The mounted
  product owns a same-origin **trusted workbench document** inside the mount
  element. This transitional document is a lifecycle/style boundary, **not**
  a security sandbox. A generated/user preview must still have its existing
  sandbox or isolated preview origin. It is not an iframe of the standalone
  public website, nor a second platform shell.
- The parent mount owns `session@1`, `chrome@1`, `i18n@1`, `tracking@1`,
  `storage@1` and release-aware SDK fetch. It passes a mount-scoped adapter to
  the trusted child, never mutates the shell's DOM outside the product root,
  removes the child on unmount, and cancels parent fetches/subscriptions.
  The frame reuses the OD client, not a mock workbench.
- The shell owns browser history. OD's router preserves its existing route
  grammar; in hosted mode it reads the shell's relative path, requests
  navigation through chrome, and publishes new UI routes only after the
  shell's URL changes. Browser Back/Forward and shell navigation share the
  same authority. The existing protected-edit guard is connected to the
  shell leave flow. Current platform same-product chrome navigation does
  not preserve replace-vs-push semantics; guard rejection restores the
  accepted URL, but can add a history entry until platform support changes.
- Shell locale is authoritative; OD follows it and requests changes through
  `i18n@1`. The frame reads shared font/semantic token values from the host.
  OD retains its light palette until its team can migrate its full token
  set without breaking light-only workspace surfaces.
- Legacy synchronous web preferences in the frame are isolated in a
  per-product `storage@1` cache. The persisted snapshot is not a multi-tab
  synchronization protocol. Shell identity and consent govern shell tracking
  (initial event-name mapping only; no raw legacy properties/identities).
  OD daemon-side telemetry and existing account/account-billing behavior
  remain separate. A shell session is not a daemon credential or a claim
  of project ownership. Set `features.platformSession` only after the
  service actually shares the shell's session authority. When enabled, the
  product is gated on a signed-in user, revokes the old frame and aborts its
  fetches on account/workspace/role changes, and partitions the scoped
  preference cache by that identity. The daemon must still authorize each
  request; this is client-side lifecycle isolation only.
- Hosted fetch, native EventSource, beacon and resource URLs map the
  daemon's existing `/api/*`, `/artifacts/*`, `/frames/*` paths into the
  product API namespace. The standalone path remains unchanged. First-party
  public assets are rewritten by the hosted build only. Hosted ordinary HTML
  previews use the existing srcDoc transport with a scoped, prefixed asset base
  (the daemon's URL-loaded HTML base is root-relative). Personal and shared
  previews wait for that existing capability before rendering relative assets;
  this avoids unauthenticated browser-owned raw asset reads. Shell routes outside
  this product are not daemon endpoints.

## Build and deliver

```sh
pnpm --filter @open-design/web build:shell
```

Output is under the repo's ignored `.tmp/od-platform-shell/` directory,
separate from Next and packaged sidecar output:

- `product/App.js`, `product/open-design.json`, `product/package.json`:
  the platform package / mount module. React/renderer, contracts and SDK remain external
  shared dependencies. `product/.vite/{manifest,design}.json` are inputs
  to od-platform's existing additional-App release packer.
- `frames/<digest>/`: independent browser bundle, HTML and public resources.
  `frame-release.json` contains its content digest. The mount is bound to
  that digest; publish this directory under the asset base plus the digest
  **before** publishing/activating the corresponding product module. Retain
  older frame graphs while their immutable app releases remain reachable.
  Local builds also retain prior digest directories.
  Do not mix these CSS/React assets into the shell's release graph.

The default public contract is derived from the mount basename:
e.g. a mount at `/design` uses `/api/design` and
`/api/design/__od_frame/<digest>/index.html`; a mount at `/studio/design`
uses `/studio/api/design` and the corresponding prefixed frame path.
No apps host is embedded. For a different future URL layout, specify
`OD_SHELL_API_PREFIX` and/or `OD_SHELL_ASSET_PREFIX` at build time as
absolute same-origin paths without a trailing slash. The asset override
is a base path, not a digest or a full URL. The platform must route those
paths in that environment; file-shaped product document deep links require
the gateway support for HTML document fallback under enabled product paths; the sub-app does not implement the platform's
future public URL migration.

The product service must serve the trusted frame graph at the asset path;
strip the product API prefix when forwarding the existing daemon-resource
paths (including streaming, uploads, URL-loaded assets and previews).
The service is responsible for authentication, per-user isolation and
authorization; the browser adapter must not replace those checks. Do not
publish arbitrary daemon-served HTML/SVG/XML documents as trusted shell-origin
pages. Serve user content on an isolated preview origin or add response-level
sandboxing (including direct navigations); the local fixture enforces this
for active daemon responses and only permits opaque-origin capability-scoped
read requests. See the
platform's additional-App delivery procedure in `docs/motion-release.md`.
No platform registry or production environment is enabled by this change.

## Local integration (loopback only)

Run the usual isolated OD daemon and standalone web via `pnpm tools-dev`
using unique ports/namespace. Read the root AGENTS.md **Daemon data directory
contract** when choosing the data root; use test data and mock agent/AMR
accounts, not a real signed-in account. Include the local gateway origin in
the daemon's allowed origins.

After building the product, run its local-only service fixture, passing the
chosen loopback origins and fixture port:

```sh
pnpm --filter @open-design/web shell:serve-local --port <fixture-port> \
  --daemon-origin http://127.0.0.1:<daemon-port> \
  --shell-origin http://127.0.0.1:<gateway-port>
```

This fixture only accepts the configured loopback gateway traffic; it is
not a public reverse proxy. Do not use it for a shared Test or production
service.

In an od-platform checkout, use the existing compose or appDelivery
mechanism with the built product package, and an environment-local registry:
`{"products":[{"name":"design","serviceUrl":"http://127.0.0.1:<fixture-port>"}],"home":"/design"}`.
For compose, make `@opendesignai/design` resolvable from the composition
file's directory (e.g. install the product package locally); use
`OD_COMPOSE` and the regular shell build. For independent delivery,
pack the product build and select its local app pointer with the existing
platform release tooling. Keep the gateway bound to loopback.
Visit the standalone web port and the gateway's `/design` separately.
The platform manifest/mount contract tests run with
`pnpm --filter @open-design/web test tests/shell/mount.test.ts`.

## Main-branch split handoff

1. Reserve the `design` registry identity, public mount/API/asset prefix
   and shared SDK versions with the platform maintainers.
2. Split the extra build and manifest into the team's independently
   published product package; publish versioned frame files and immutable
   mount graph together. Keep standalone Next and CLI/daemon builds intact.
3. Wire the actual isolated OD service and authorization in fixed Test;
   verify identity/tenant binding, uploads, streams, preview and export
   links, historical release retention and logout. Do not point a shared
   gateway at the local privileged daemon.
4. Gradually remove the legacy document boundary by scoping CSS/portals,
   adopting shell tokens and native mount-local lifecycle, and migrate
   storage/analytics schemas and product-specific settings. Validate the
   full feature matrix and the later /studio routing contract before
   enabling the product for shared users.

## Restricted fixed Test rehearsal

The separate `deploy/Dockerfile.shell-test` is for a synthetic workspace
behind an approved fixed Test gateway and Cloudflare Access only. It runs
the real loopback daemon and a deliberately narrow product-facing service,
not the local reverse-proxy fixture. No provider or personal credentials
are supplied. The deployment must supply an explicit isolated data root
as defined in the root AGENTS.md daemon data directory contract, enforce
the non-root/read-only container policy and deny external egress. Its
project/file operations are limited to small disposable synthetic content;
agent runs, imports, deployment, account, and credential configuration are
not available. Do not put real content in this workspace.

The Test image and immutable mount graphs are built from reviewed source
by the platform's fixed Test publication workflow. Retain the frame
graphs referenced by both candidate and approved fallback releases. The
service has a separate readiness port. An isolated container smoke test
is provided in `deploy/shell-test-smoke.ts`. Keep the Design registry
opt-in disabled until the service, approved release pointer, remote shell
and Access admission are verified. This is not a hosted production OD
backend or an authorization/multi-tenant migration.
