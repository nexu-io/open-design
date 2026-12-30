# Repository size and optional media

Source, template guides, small assets and browser dependencies remain in ordinary Git. README artwork and optional Library previews above 100 KB are served from immutable public R2 URLs and recorded in `repository-media.json`. Large contribution media first uses Git LFS. Automatic publication after merging replaces eligible media and game payloads with verified R2 references. Registered optional media bytes, source credits and their integrity manifests are unchanged.

Local catalog reference images and gallery covers use WebP at their original dimensions. The conversion uses `cwebp -q 85 -m 6 -sharp_yuv`; source links, paths and manifest hashes describe the checked-in WebP files. Each affected template records the encoding in its provenance. Original CMS archives, source-video identities and remote-media locks remain unchanged. For new reference screenshots, prefer WebP and check small text at its intended display size before refreshing the source manifest.

Embedded documentation images must fit GitHub's 5 MB image-proxy limit. Three larger GIFs use smaller display versions while their unchanged originals remain publicly downloadable; see [display encoding and original links](readme/RESOURCES.md#retained-local-collection).

## Clone and run

```sh
git clone --depth 1 https://github.com/nexu-io/opengame.git
cd opengame
git lfs install --local --skip-smudge
npm ci
npm run build:studio
npm start
```

`--depth 1` avoids downloading old history. Omit it when you need the history, or run `git fetch --unshallow` later. A full clone still downloads large ordinary Git objects from old commits. Game Studio keeps catalog metadata (`game.json`), covers (`cover.webp`), the offline Tidebreaker starter in ordinary Git, while the bulk game catalog is pinned by SHA-256 in `templates/game-downloads.json` and downloaded on demand from immutable public R2 bundles (`https://releases.open-design.ai/open-game/games/objects/<sha256>.zip`) into the workspace cache. Remaining in-repo templates with binary assets in Git LFS hydrate on demand when played or remixed (or manually via `git lfs pull --include="templates/games/<game-id>/**" --exclude=""`).

To run the local Game Studio against the published Prism game directory, set `APP_PRISM_ENV=dev` or `prod` and set `APP_PRISM_INTERNAL_ORIGIN` to the internal Prism HTTPS origin before starting the server. The server checks the selected environment for a new publication on catalog or template access at most once a minute. It verifies and caches the exact archives referenced by the published cards in the local workspace. The corporate network is required for a cold source download. After a successful refresh, the cache retires superseded publications last used over an hour ago. It keeps archive objects referenced by either environment. Workspace games and Remix copies use normal local storage. To prepare a snapshot separately, run `node scripts/sync-prism-game-templates.ts dev /path/to/cache` and set `APP_PRISM_TEMPLATE_DIR` to the returned templates directory. Use a separate cache directory for a snapshot you want to keep pinned.

The corporate OpenGame server can use Prism's internal file library for migrated games. Mount the verified Prism bundle index as a read-only JSON file and set `APP_PRISM_BUNDLE_INDEX` to its path before starting the server. The file uses the same `schemaVersion: 1`, `games[id].sha256`, and `games[id].bytes` format as `templates/game-downloads.json`. Preview and Remix for those IDs use the pinned archive at `/files/<sha256>` on `APP_PRISM_INTERNAL_ORIGIN`. Other IDs follow the existing release or local source path. To roll back, mount the previous index and restart.

### Contribute a hosted game without Prism access

Use the Node version pinned in CI. A normal checkout reads the repository catalog and downloads games from the public release CDN. For a game with source in `templates/games/<id>/`, edit that source directly. For a card-only game, open its verified R2 bundle in a separate directory:

```sh
node scripts/game-template-edits.ts open 3d-mahjong ../game-work
APP_PRISM_TEMPLATE_DIR="$PWD/../game-work" npm run dev
```

Edit the files in `../game-work/3d-mahjong/` and refresh the preview. To contribute the change, close the preview, then run:

```sh
node scripts/game-template-edits.ts save 3d-mahjong ../game-work
git diff --stat
git status --short
```

Include the changed source under `templates/game-edits/<id>/`, the download index, and any changed card or cover in your PR. The edit stores the original public bundle digest, changed files and deletions. Unchanged artwork stays in R2. For card-only games pinned as a single-file hosted HTML bundle (`"format": "html"` in `templates/game-downloads.json`), `open` downloads the verified HTML file alongside the repository `game.json` card and `save` records a standard edited ZIP pin while preserving the original HTML base pin in `edits.json`. Reviewers can run the same `open` command against the PR using a fresh directory even before its new bundle has been published. Do not commit the expanded working directory. Each changed file in a hosted edit must fit the 1 MiB ordinary Git limit. Unchanged files can be larger. Larger replacements require a maintainer to publish a new base bundle before updating the pin. A merged edit pin becomes available on the public CDN when the main publisher finishes. If publication fails, rerun the publisher for that commit after correcting the failure; the prior object remains available by its original digest.

### Deliver a GitHub template change to Prism dev

When template changes reach `main`, **Deploy game templates to Prism dev** runs two jobs on separate GitHub-hosted Ubuntu machines. The staging job scans the source, builds the catalog and playable ZIPs for the push commit, and retains the artifact for seven days. Only the deploy job can use the `prism-dev` environment. It loads the importer and its helpers from the exact trusted main commit running the workflow and reads the selected build artifact as data. **Publish playable game template bundles** independently distributes the public R2 copies.

The newest template push publishes automatically to `dev/default` after staging. Its version is `0.YYYYMMDD.<workflow-run-number>` using the push commit date. A superseded push skips publication. For a manual preview, open **Actions → Deploy game templates to Prism dev → Run workflow**, choose `main`, enter the full 40-character main commit SHA with a retained artifact, and select **plan**. The summary gives aggregate counts. To apply that build, select **publish** and enter a new `MAJOR.MINOR.PATCH` dev version. Older commits can use a retained catalog from a successful main public publisher run and its digest-pinned public ZIPs.

#### Configure the protected dev environment

In repository **Settings → Environments → prism-dev**, restrict deployment branches to the selected branch `main`. Keep reviewed workflow and importer changes on protected `main`. The Warp operator submits three HTTPS forwarding rules for approval, each restricted to its specific upstream host, the `github:actions` source IP set and header tokens (`X-Warp-Token`). Configure the following rule IDs and endpoints. Confirm the gateway accepts the largest staged archive, including its multipart upload overhead.

| Warp rule ID | Allowed upstream methods and paths |
| --- | --- |
| `opengame-prism-dev-api` | `GET /api/machine/v1/whoami`, `GET` and `POST /api/machine/v1/editorial`, `POST /api/machine/v1/files` |
| `opengame-prism-dev-files` | `GET /files/*` for content-addressed player and archive reads |
| `opengame-prism-dev-channel` | `GET` on the exact game resource path `/resources/<game-resource-id>/channels/default/main.json` |

Once the rules are active, the rule owner issues a forwarding token for each and supplies its HTTPS gateway base ending in `/w/<rule-id>`. Use a dedicated Prism machine identity. The token console currently issues site-wide identities. For a restricted identity, its allowed resources must include the game resource and its workspace grant must cover the configured destination. The importer checks the game resource and its workspace against Prism before editing. Plan requires `content:read`. Publish also requires `content:write`, `files:write` and `dev:publish`. The importer rejects `prod:submit`. Hand the following values to the environment administrator through a private credential channel. Store each value as a `prism-dev` environment secret.

| Environment secret | Operator-supplied value |
| --- | --- |
| `OPENGAME_PRISM_MACHINE_WARP_URL`, `OPENGAME_PRISM_MACHINE_WARP_TOKEN` | Machine API gateway and its route token |
| `OPENGAME_PRISM_FILES_WARP_URL`, `OPENGAME_PRISM_FILES_WARP_TOKEN` | File gateway and its route token for player and archive reads |
| `OPENGAME_PRISM_CHANNEL_WARP_URL`, `OPENGAME_PRISM_CHANNEL_WARP_TOKEN` | Channel gateway and its route token for the live dev publication |
| `PRISM_TOKEN` | Prism machine credential authorized for the required file, draft and dev operations |
| `OPENGAME_PRISM_DEV_CHANNEL_URL` | Canonical HTTPS game directory channel JSON for `dev/default` |
| `secrets.OPENGAME_PRISM_INTERNAL_ORIGIN` | Existing GitHub environment secret for the canonical bare HTTPS file origin. The workflow passes its value to the importer as `APP_PRISM_INTERNAL_ORIGIN`. |
| `OPENGAME_PRISM_PLAYER_URL` | Approved player URL on that origin at `/files/<sha256>` |
| `OPENGAME_PRISM_WORKSPACE`, `OPENGAME_PRISM_FOLDER` | Destination workspace and folder for the game archive library |

The gateway addresses carry runner traffic. The importer writes canonical file and player references into Prism cards. Keep gateway mappings, credentials, internal addresses and per-card diagnostics in private operational records. The runner needs HTTPS access to GitHub, its artifact storage, Powerformer Warp and, for legacy artifacts, the public release CDN.

#### Verify a deployment or recover a failed attempt

1. Run **plan** with a retained build. It checks the machine identity, downloads the player and verifies its SHA-256, reads the live dev channel and computes aggregate changes. Exercise archive upload, draft save and publication with an authorized **publish** run containing changes. A matching catalog finishes as a no-op.
2. The importer verifies archive sizes and SHA-256 digests. Each game archive may be up to 50 MiB. Apply checks the current dev head, saves the planned locales, compares their contents, publishes to dev, and reads back the live result. Verify player playback separately by opening a changed game in dev. Production promotion belongs to Prism operators.
3. For an artifact failure, confirm the SHA, main staging result and artifact retention. For a gateway failure, have the Warp operator inspect the rule’s traffic audit at the run time. Check rule approval, source IP set, allowed method and path, and forwarding token expiry. For an upstream authorization failure, check the Prism credential and its workspace and folder permissions. Check the canonical player URL, file digest and archive size when file verification fails.
4. For an interrupted publish, check the live dev head and draft for the selected commit and version. Retry the same commit and version after resolving a transient failure. The runner keeps logs and receipts only in a private temporary directory for that attempt. Recovery on a fresh runner uses Prism state. If another editor changed dev or the existing draft conflicts with the intended contents, review a fresh plan and reconcile the conflicting state before publishing. Coordinate with editors so one publication runs at a time.

Existing editorial order, visibility, tags, CMS-only cards and translations missing from Git are preserved. New cards start hidden; editors choose when to list them. An explicitly withdrawn repository template is hidden. Updated playable sources reference the new package. The shared ZIP player follows the new package. Custom standalone preview URLs and editorial cover overrides remain managed in Prism. When changing the gameplay of a template with a standalone preview, update and check that preview in Prism as part of the release. The normal local startup continues to use the repository and R2. Only an internal tester who opts into `APP_PRISM_ENV=dev` needs Prism connectivity.

**Internal vs. public Prism asset boundary:** Do not mix internal source archives with public playable URLs in Prism CMS. Editable source project ZIPs (`source`) stay on internal Prism storage (`--visibility internal` on `APP_PRISM_INTERNAL_ORIGIN`) so the Prism copy is not exposed on the public Prism CDN (separately from repository-published R2 bundles managed via `templates/game-downloads.json`), whereas covers (`coverImageUrl`) and public website playback links (`url`) for visible templates must point to public CDN assets (`https://r.open-design.ai/files/<sha256>`) — specifically standalone, runtime-only playable HTML artifacts with catalog metadata stripped and required third-party license notices preserved. See [templates/AGENTS.md](../templates/AGENTS.md) for the full publication checklist.

The checked-in `.lfsconfig` excludes LFS downloads by default. Normal clones with Git LFS installed keep pointers until you request the media. Without Git LFS installed, pointers remain ordinary text files. GitHub and local Markdown viewers load registered public README images/GIFs directly, without CMS authentication or an LFS download. Those previews require internet access. Built-in Studio templates and repository catalog source retain their local dependencies. Linked CMS references are not made available offline.

The preview migration removes 134,065,890 bytes from the default working tree. It preserves all catalog entries and their local source assets. The WebP conversion reduces 2,008 local images from 74.2 MB to 23.0 MB without an additional download step. The Git checkout has an advisory target of 128 MiB; it includes every tracked path even when identical files share a Git blob. Exceeding that total reports a warning without blocking contributions or media cleanup. Installed dependencies, optional downloads and old history are separate from this total.

## Download only what you need

Install [Git LFS](https://git-lfs.com/), then initialize it in the checkout:

```sh
git lfs install --local
```

Choose one scope and override the default exclusion explicitly:

```sh
# Reference films for one optional Library Skill.
git lfs pull --include="library/skills/openmotion-design-remix/**" --exclude=""

# Presenter Tech archive and its full preview video.
git lfs pull --include="library/templates/presenter-tech/**" --exclude=""

# Full README reference films; public images/GIFs do not need this.
git lfs pull --include="docs/readme/**" --exclude=""

# Everything needed for complete plugin/platform bundles and resource verification.
git lfs pull --include="docs/readme/**,library/**,examples/**,templates/games/**" --exclude="library/templates/catalog/**"
```

For a contributed catalog template, use the [template-specific pull command](template-repository.md#contribute-media-without-cms-access). LFS objects are fetched from the selected remote; reviewing a fork contribution requires the remote that holds its objects. A pointer is not playable video or an executable archive. Full bundles and Library Skill copying refuse unresolved pointers with a download command. Fetch the selected Motion Design profile before materializing it. Once fetched, those resources retain their existing offline behavior.

## Automatic publication after merging

Contribute source and large assets in the normal PR. Keep small images/fonts in ordinary Git; put catalog media under `source/assets/lfs/` and use Git LFS for large binaries elsewhere. File, manifest, license and secret checks still apply before merging. Contributors do not need R2 credentials or a manual Actions step.

Every push to `main` starts `publish-template-catalog.yml`, now named **Publish and clean repository assets**. It replaces the separate game publication and manual PR preparation workflows:

1. Check out current merged `main` and fetch the required LFS sources. Serialized runs reconcile the latest tree, including assets left by a failed earlier run.
2. Upload eligible media and playable game bundles using the existing immutable SHA-256 namespaces. Verify public bytes before deleting any source. Publish the source catalog so consumers do not wait for cleanup CI.
3. Replace media links, source hashes and download records together. Games retain their card, cover, Markdown documentation and licenses; Tidebreaker remains a local offline starter. Other games use `templates/game-downloads.json` to download their verified bundle when played or remixed.
4. Validate the cleaned tree, push an automation branch and open a cleanup PR. The existing maintainer token allows its CI to run. Automatically Squash merge only after CI, required review and unresolved-thread rules permit it; no branch protection is bypassed.
5. Publish the resulting main catalog. The next main run finds no remaining cleanup and creates no extra PR.

A failed upload or public readback leaves source on main. A changed main head stops a stale cleanup before it is proposed or when it is checked for merging. Failed CI, conflicts, review requests or a timeout leave the cleanup PR open and preserve main's source. Retry the failed run after resolving its cause, or let the next main push reconcile outstanding source. Existing cleanup branches are reused only when their exact tree and parent match; closed PRs are not recreated. Files excluded from game bundles, including hidden files and local publication records, are also excluded from cleanup.

### Repository configuration

Use the existing `OPENGAME_MEDIA_MAINTAINER_TOKEN` with repository contents, PR and check-read access. It pushes the cleanup branch and opens/merges its PR; a default Actions token would not trigger that PR's CI. The original contributor PR and fork do not need maintainer edits.

The workflow reuses `OPENGAME_R2_ACCESS_KEY_ID`, `OPENGAME_R2_SECRET_ACCESS_KEY`, `OPENGAME_R2_BUCKET` and `OPENGAME_R2_ENDPOINT`. The public origin is `https://releases.open-design.ai`; new objects stay in the OpenGame namespaces. Existing hash-verified OpenMotion URLs remain readable. The workflow does not deploy the application or publish npm packages.

### Read and package transferred media

Catalog search and MCP detail read local source and return the public preview/poster URL. They do not download media in the background. HTML and Markdown use public asset URLs. Reading the logical source asset through the local API downloads and verifies its bounded body.

For legacy Skill cards without a versioned Studio preview source, the registered URL in `repository-media.json` takes precedence for both animations and WebP posters. Existing covers without a registry entry use their [pinned public source snapshots](../studio/skill-cover-attribution.md). New animations and posters use Git LFS in their PR and receive registered URLs during automatic publication after merging. If the preview host is unreachable, Studio falls back to the Skill card's built-in motif illustration.

Skill cards and curated Model Hub showcases stream previews from immutable public URLs. To add or replace a Studio preview, commit its source with Git LFS under `studio/preview-media/` using its logical filename (for example `bubble-field.mp4` or `hub-sd-1.mp4`). A new filename also needs a Studio consumer. Both the image build and the release job derive the same content hash from the LFS pointer or hydrated bytes. Older previews retain their entries in `repository-media.json`; a versioned source takes precedence for the same filename. The [cover attribution](../studio/skill-cover-attribution.md) records the historical source snapshots.

Before promoting images to cloud test, the release workflow verifies every referenced Studio preview on the public CDN and hydrates only missing Git LFS sources on demand before conditionally creating missing objects. Already-published previews remain unhydrated pointers during routine deployments so GitHub LFS bandwidth is not spent re-downloading existing media. A hash, size, upload or public readback failure blocks promotion. Only the current release's filename-to-hash map is included in the client. Each environment activates its map by deploying its image digest, so an updated test image and a previous production image can use different versions concurrently. Both use the shared public, immutable media store. Unpublished or confidential assets do not belong there. This workflow does not promote production or publish the Prism template catalog.

Other optional media retains its local logical path in `repository-media.json`. Fetch one scope or the complete legacy set:

```sh
npm run media:pull -- library/skills/openmotion-design-remix

# Recover original README artwork at its recorded local paths.
npm run media:pull -- docs/readme

# Fetch a prepared Skill preview for local editing.
npm run media:pull -- studio/src/motion/skill-covers/example.mp4

# Restore registered media used by full bundles and resource verification.
npm run media:pull
```

Only those registered files are downloaded, with size/hash verification and atomic replacement. Skill card animations and WebP posters are excluded from an unscoped pull because Studio loads them on demand. These commands do not fetch all catalog media. Legacy files still in LFS need the scoped pulls above. Full bundles and resource verification explicitly fetch both stores; npm application packages exclude showcase and optional Library payloads.

### Checks and history

Stage changes, then run `npm run templates:check` and `npm run storage:check` to validate the final tree. Ordinary Git checkout contents above 128 MiB produce an advisory warning, including the measured size, rather than a validation failure. This applies to PR CI, local checks and media preparation, including new growth. The catalog has no separate aggregate hard cap. The publication job validates its cleaned index before opening the automatic cleanup PR. Newly staged ordinary files above 1 MiB still fail. Catalog small assets are limited to 100 KB, media files to 50 MiB and total assets per template to 150 MiB. Metadata, source manifests, canonical URLs, identities and duplicate local/remote storage are checked without downloading media.

PR CI validates source, manifests and canonical LFS pointers without R2 credentials. An explicit base SHA can additionally audit new history. Post-merge cleanup removes files from the current tree; it does not rewrite Git history or delete historical LFS objects. Old commits remain reproducible, and normal clones still exclude optional LFS downloads by default.
