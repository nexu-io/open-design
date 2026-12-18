# OpenDesign platform sub-app (integration branch)

The mounted workbench uses the browser cloud entry. Standalone Next.js
retains its own cloud detection and local daemon support. No platform registry
or service is enabled by this adapter.

## Boundaries

- Product id: `design`. The platform manifest exposes `./App` with mount
  contract version 1. The host imports a small ES module; the module does not
  import shell implementation code.
- The existing client application is still React 18, with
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
  The frame follows the host theme on startup and on subsequent changes.
- Enable `features.platformSession` only with an authenticated platform
  gateway. The mount requires a signed-in shell user and workspace. Account,
  workspace and role changes revoke the frame, abort pending SDK requests and
  switch the storage partition. The shell owns sign-in and sign-out. A 401 is reported with the accepted shell URL as the return path.
- The browser requests the prefixed `/auth/session` and `/api/workspace/context`.
  Only the gateway issues request assertions. The browser forwards the verified
  workspace and member selection on cloud requests. It cannot infer the AMR
  member from a shell account or restore a different tab choice on denial.
  Missing or invalid cloud sessions never open the local workbench.
- The cloud workspace retains its existing navigation and companion controls.
  Hosted landing prompts go to the host through the companion event handler.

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

The trusted static service supplies the frame at the asset path. Strip one
outer product prefix for cloud calls, preserving the inner `/api/design` path.
Never expose generated documents as trusted frame assets. Authorized project
previews use sandboxed srcDoc with scripts disabled.

## Local validation

Run the contract, lifecycle and cloud session checks with
`pnpm --filter @open-design/web test tests/shell/`. Compose the built product
with a loopback platform shell and mock the cloud service and shell account
summary. The old daemon-only service fixture and synthetic Test image do not
provide the mounted cloud session contract. Keep them off the cloud route.

## Hosted CI artifact

From a clean Linux checkout of the reviewed commit, run the platform entrypoints.

```sh
export SOURCE="$(git rev-parse HEAD)"
node packages/design/build/install-hosted.mjs
npm run build:design:hosted
node packages/design/build/verify.ts packages/design/out/hosted "$SOURCE"
```

Both entrypoints check the clean checkout before invoking npm. Vite copies
the entire `apps/web/public` tree, so the check rejects untracked files there
even when Git ignores them. CI must supply the exact Design commit in SOURCE.
The installer requires a numeric pnpm pin and disables lifecycle scripts in
npm exec and the frozen web dependency install. The build runs focused tests
and the existing dual build. It rejects custom prefixes. Extract the artifact
into a dedicated directory, as verification rejects extra top-level entries.
Under `packages/design/out/hosted/`:

- `dist/` is the platform App packer input. Keep both hidden Vite descriptors
  and `frame-release.json`. The App embeds the same frame digest.
- `frames/<revision>/` is the trusted static tree. Retain it separately for
  every reachable release. Never serve its HTML via the App asset handler.
- `inventory.json` binds the source commit, shared package ranges, App files
  and current frame files by SHA-256. Verification ignores older sibling
  revisions. Only use the revision listed in the verified inventory.

The Design-specific platform packer can also consume the original
`.tmp/od-platform-shell/` layout from the same run. It copies the frame
descriptor into the module before packing. A job collecting only `dist/`
still needs the separate frame tree for delivery.

The `design-hosted.yml` workflow is opt-in via `ENABLE_DESIGN_HOSTED_BUILD`.
It builds only on `cloud/main`, retains a unique artifact for 90 days subject
to repository limits, and attests the inventory in a separate job. Verify
the downloaded inventory before comparing the full tree with the reviewed
checkout's verifier. Run from a trusted checkout with `SOURCE` set to the
reviewed SHA and `HOSTED` pointing to the extracted artifact.

```sh
gh attestation verify "$HOSTED/inventory.json" --repo nexu-io/open-design \
  --cert-identity https://github.com/nexu-io/open-design/.github/workflows/design-hosted.yml@refs/heads/cloud/main \
  --source-ref refs/heads/cloud/main --source-digest "$SOURCE" --deny-self-hosted-runners \
  --predicate-type https://slsa.dev/provenance/v1 &&
  node packages/design/build/verify.ts "$HOSTED" "$SOURCE"
```

This provenance covers the Design build. The platform rebuilds the same
commit, signs its own release descriptor and owns long-term archival.
Do not retire an older frame when a CI artifact expires.
