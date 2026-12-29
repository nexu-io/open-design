# OpenGame in the OpenDesign shell

The package name `@opendesignai/game` follows the host's product package convention. The manifest uses the short name `game`. The only platform mount point for Game is `/studios/game`. The router reads its basename from `ctx.basePath`. The package uses its own npm lockfile for the OpenDesign dev runtime and Vite 8, so the standalone Studio build can continue using Vite 6. [Manifest](../packages/game/open-design.json) · [Package](../packages/game/package.json)

| File | Responsibility |
| --- | --- |
| [`open-design.json`](../packages/game/open-design.json) | Declares the mount, required session and storage capabilities, optional services, legacy storage keys and localized navigation. |
| [`src/App.tsx`](../packages/game/src/App.tsx) | Connects the shell bridge, mounts the router and React root, and releases them on unmount or failed setup. |
| [`src/GameWorkspace.tsx`](../packages/game/src/GameWorkspace.tsx) | Provides the existing conversation workspace, task list, completion notices and product-scoped feedback. |
| [`vite.config.ts`](../packages/game/vite.config.ts) | Builds the ESM library with stylesheet imports, keeps host peers external, and rejects legacy build inputs. |
| [`vite.dev.config.ts`](../packages/game/vite.dev.config.ts) | Serves the prebuilt shell and the Game source through the same Vite server. |
| [`check-dist.mjs`](../packages/game/check-dist.mjs) and [`package.test.mjs`](../packages/game/package.test.mjs) | Scan the built artifacts and exercise manifest validation, the mount lifecycle, and package boundaries. |

## Local development

Use the Node version pinned in CI. Configure [registry access for the Studio dependencies](opengame-setup.md) and install both lockfiles from the repository root. The Game source build uses the root installation for Studio imports and the shared Tailwind Vite plugin. [CI configuration](../.github/workflows/ci.yml)

~~~sh
sh scripts/cloud-npm-ci.sh --include=optional
npm ci --prefix packages/game
npm run dev:game:ui
~~~

Open [Game Studio](http://127.0.0.1:5173/studios/game). The development shell derives its home from the product binding. Use `npm run dev:game:ui -- --port 5191` to select another port. The UI server does not provide a Game backend. An unavailable catalog shows a retry action. Local draft videos require Git LFS content.

### Routes and existing bookmarks

The shell owns the public mount point and the alias rules. The product uses the supplied basename and relative paths. It never installs a second router at an old alias.

| Address | Behavior |
| --- | --- |
| `/studios/game` | Game home. A nonempty `game` takes precedence over the legacy `id`. A `chat` restores the conversation. |
| `/?page=game&id=:id` | The shell maps an unambiguous Game bookmark to `/studios/game?game=:id`. Existing nonempty `game` wins. Duplicate route keys and conflicting checkout or project parameters stay with the shell. |
| `/game`, `/game/app`, `/studios/game/app` | The shell canonicalizes old bookmarks to Game home and preserves the query and fragment. |
| `/game/explore`, `/game/app/explore`, `/studios/game/explore` | Open the template directory. |
| `/game/editor/:id`, `/game/app/editor/:id`, `/studios/game/editor/:id` | Request the named Game object through the Game service. Opening the route never creates a replacement project. |
| `/game/play/:slug`, `/game/app/play/:slug`, `/studios/game/play/:slug` | Resolve the exact trial. Preserve the requested publication and show a recovery message if it is unavailable. |
| `/studios/game/shorts`, `/studios/game/arcade/level`, `/studios/game/text-to-video` | The platform retains the corresponding Motion bookmarks. Explicit Motion paths stay with Motion. |
| Other unmatched paths that reach the product | Show a missing page with a link back to the supplied Game root. |

A cached 301 from `/game` can bypass the alias rule. Keep the canonical mount available during rollout and rollback. The standalone router handles historical bookmarks independently. Its exploration and editor aliases continue to use standalone destinations. Test old redirects with cold and warm caches. Only a verified object or trial counts as a successful reopen.

Build the package with `npm run build:game`. It produces `packages/game/dist/App.js` and its type declarations, then scans the artifacts. Consumers continue to import `@opendesignai/game/App`. Run `npm run test:game` to rebuild and verify the package. The Game product contracts job runs the same tests with both sets of locked dependencies. React, React DOM, React Router, and the OpenDesign contract and SDK are host peers. [Build configuration](../packages/game/vite.config.ts) · [Package tests](../packages/game/package.test.mjs)

## Pack and audit the platform product

The platform consumes the bundled npm release. Increment the prerelease number for each candidate, keeping the package, lockfile, manifest and registration version in sync. The [packaging test](../packages/game/audit.test.mjs) checks the extracted runtime against `dist/`, including entry and lazy styles, and verifies the license and both manifests. The [audit plugin](../packages/game/build/audit.ts) retains first-party code and generated modules in `out/npm/src/` and records resolved edges, chunk membership and input digests in `out/npm/sources.json`. The tarball includes the complete `src/` tree for platform boundary checks. Only the audit index at the package root stays local. The distribution budget counts `dist/` files excluding source maps. Super Agent remains in Studio. The release retains the artwork notices in `dist/notices/`.

After building, run the following commands from the repository root with an absolute path to a platform checkout in `OD_PLATFORM`. The first command packs and extracts the release before running both CLI checks. The remaining commands retain the tarball for measuring an actual cold mount in a fresh Playwright Chromium context. Install the matching Chromium binary if needed.

~~~sh
npm run check:platform --prefix packages/game -- "$OD_PLATFORM"
candidate=$(mktemp -d "$TMPDIR/game-candidate.XXXXXX")
npm pack ./packages/game/out/npm --pack-destination "$candidate" --json
tar -xzf "$candidate"/*.tgz -C "$candidate"
npm run measure:cold --prefix packages/game -- "$candidate/package"
~~~

The [registration draft](../packages/game/product.json) points local composition at the Game backend on port 4174 through the container host. Game reuses the platform session through `session@1`. The empty `session` object declares no additional cookie. The schema allows only an optional cookie name and the existing shared cookie already belongs to Motion. No environment beyond local is enabled. Roll back by disabling the Game registry entry.

The initial owner is `heggria`. The draft pin is a placeholder. At registration, the platform team replaces the commit and SHA-512 integrity in `od-platform/products/game/product.json` with those of the real tarball built from the final `pilot/mfe` head. The archive cannot contain its own final integrity.

The temporary first-load allowance is 196,608 gzip bytes. Restore the 102,400-byte limit and meet it before lane acceptance. The whole distribution must stay within 2,000,000 gzip bytes. The [candidate report](opendesign-game-checks.md) separates the static calculation from actual Game requests through the first visible composer. Both entry and deferred CSS must be scoped and the shell must load each imported stylesheet.

## Build a hosted browser release

Game delivers this build independently for the standalone site. It is outside the platform checks.

A hosted build needs the repository root dependencies for the existing Studio workspace, the design system and Tailwind. Installing only the Game subdirectory leaves those imports unresolved. In a clean checkout with the Node version pinned by CI, run these commands from the repository root.

~~~sh
node packages/game/build/install-hosted.mjs
npm run build:game:hosted
~~~

The [hosted installer](../packages/game/build/install-hosted.mjs) stages the root lockfile and npm overrides in a temporary directory. It excludes the two private standalone runtime SDKs, checks public registry URLs and integrity metadata, and installs both dependency sets with lifecycle scripts disabled. It uses no registry credentials and leaves the tracked manifests and locks intact. Use a separate checkout for standalone runtime development.

With the normal development dependencies already installed, run just `npm run build:game:hosted`. The two builds can coexist. The standalone browser release lives in `packages/game/out/hosted/dist`. Platform composition uses the npm tarball exclusively.

- `.vite/manifest.json` identifies `App.js` as the only entry. Imports refer to chunk keys. The shell attaches `App.css` once for the entry and its lazy views.
- `.vite/game.json` contains the complete product manifest and ranges for the shared specifiers used by the modules. The host supplies those modules through its import map.
- The public files use relative release paths. Text versions of the artwork notices retain the original contents. Type declarations stay with the npm package.

The [hosted check](../packages/game/check-hosted.mjs) verifies the graph, peer ranges, stylesheet references and gateway file types, then applies the existing browser isolation checks. To repeat the Game contracts job, run `npm run test:game`, `npm run build:game:hosted` and `node --test packages/game/hosted.test.mjs` in that order.

## Check the workspace boundary

`npm run test:game` type-checks the [workspace import](../packages/game/fixtures/workspace.ts) against Studio source and generates only the public mount declaration. The mount waits for account and storage initialization, binds the active host, then loads the workspace. Run `npm run probe:workspace --prefix packages/game` to check the real import graph, including lazy modules, in memory. A forbidden input fails the probe and the package build.

Register each mounted adapter in its own [mapping fragment](../packages/game/src/host/chrome/mappings.ts). Give the exact repository path, the adapter path relative to the fragment, and the required runtime exports. Declare the listed names explicitly, including named re-exports. The contract test checks each adapter independently before assembly and cannot infer names from star exports. The [resolver](../packages/game/build/resolve-host.ts) applies to the Game dev server and build, including workers. Standalone Studio retains its [browser defaults](../studio/src/gameHostBoundary/).

Bind one [GameHost](../packages/game/src/host/types.ts) before loading the workspace. Keep the concrete event schema and language list with their owners. The shared binding exposes only tracker flushing and read-only translation tools. Capture the binding and account scope when starting asynchronous work. On completion, check that both are still current. Release subscriptions and abort the binding on unmount before starting another mount.

## Move Game Studio into the product

1. **Isolate the existing Game Studio.** Start in `studio/src/motion/game/`. Keep `studio/src/super-agent/` together in OpenGame and integrate it as a single module. Replace direct dependencies on the old shell, auth, billing, reporting, and editor modules in the Game build. Import the workspace from its existing location. Use that entry and preserve the `mount(el, ctx)` lifecycle. [Game Studio source](../studio/src/motion/game/) · [Super Agent source](../studio/src/super-agent/) · [Mount entry](../packages/game/src/App.tsx)
2. **Connect host capabilities.** Define adapters where the isolated code needs them. Use `connectShell(ctx.bridge)` for session and host services, and wrap the workspace with `ShellProvider` from `@opendesignai/shell-sdk/react`. Use `createI18n` with a Game-only catalog and load messages by locale. Use `chrome@1` for cross-product navigation, `setTitle`, and `setLeaveGuard`. Release subscriptions and clear leave guards at unmount. Declare each used capability and localize shell navigation with `od.app.nav[].label_i18n`. Route product API requests through a Game client with the same-origin `/api/game` base once the gateway mounts it. [Manifest](../packages/game/open-design.json)
3. **Migrate browser storage.** Replace direct browser storage access with `storage@1` and apply the mappings below. Keep `swrCache` in memory. Keep IndexedDB, service workers, BroadcastChannel, and direct cookie access outside the product. [Storage mappings](#browser-storage-migration) · [Artifact check](../packages/game/check-dist.mjs)
4. **Connect analytics.** Bind `createTracker` from `@opendesignai/shell-sdk/react` to the mount context and send events through `tracking@1`. Preserve `studio_id: "game"` and the `game_*` area values. Coordinate `product_surface` with Motion and the shell before adding it to Game's event schema. Declare `od.tracking.product` as `opengame` and let the shell supply the product identity. Verify that the shell validates and delivers events by product before enabling production tracking. Game does not include a share identifier in creation or remix requests without a current consent and attribution source. [Tracking events](../tracking/events.ts) · [Manifest](../packages/game/open-design.json)
5. **Isolate styles and portals.** Scope styles to `[data-od-product="game"]`, use the shell's `--od-*` tokens and theme, and mount portals inside the product root. Keep global preflight out of the build. Use `game-*` keyframes and `--game-*` custom property registrations with `inherits: false`. Verify that entry and lazy chunks import their stylesheets, that the `globals.styles` check passes, and that switching products in either theme preserves shell styles. [Artifact check](../packages/game/check-dist.mjs) · [Package tests](../packages/game/package.test.mjs)
6. **Hand off routes and composition.** Mount Game at `/studios/game` on the platform. Define child routes relative to the basename supplied in `ctx.basePath`. Register the Game ESM mount and service in the OpenDesign product registry for build-time composition. The shell owns old bookmark redirects. Check the route matrix above against the assembled shell before cutover. Verify direct loads, refresh, back navigation, and product switching in the combined shell. For a future runtime composition, add a Module Federation remote exposing `./App` and verify the remote's CSS and shared React, React DOM, React Router, and SDK peers in the host. [Mount entry](../packages/game/src/App.tsx) · [Build configuration](../packages/game/vite.config.ts)

### Browser storage migration

The manifest declares storage schema version 1. The shell writes Game keys under `od.game.v1.*`, Motion keys under `od.motion.v1.*`, and shell keys under `od.shell.v1.*`. The [Game key mapping](../packages/game/src/host/storage/keys.ts) exports these migration claims as `od.storage.legacyKeys`. For prefix rules, put a trailing `*` on both the legacy and target keys so the same suffix is used on each side. On a missing read, the shell copies a matching same-origin value and keeps the legacy value for rollback. Check for duplicate claims in each area across the shell, Motion, and Game before enabling migration.

| Legacy key | Game key | Area |
| --- | --- | --- |
| `openmotion.assets.has-my-games` | `assets.has-my-games` | `session` |
| `om.game-feed.next-tip.v1` | `feed.next-tip.v1` | `local` |
| `om.game-feed.nudge-dismissed.v1` | `feed.nudge-dismissed.v1` | `session` |
| `om.game-feed.audio.v1` | `feed.audio.v1` | `local` |
| `om.game-feed.seed.v1` | `feed.seed.v1` | `session` |
| `om.game-feed.reactions.v1` | `feed.reactions.v1` | `local` |
| `om.game-feed.reactions.v2:*` | `feed.reactions.v2:*` | `local` |
| `openmotion.game.community.visitedPending` | `community.visited-pending` | `local` |
| `openmotion.game.community.seenIds` | `community.seen-ids` | `local` |
| `openmotion.game.community.following` | `community.following` | `local` |
| `openmotion.game.community.liked` | `community.liked` | `local` |
| `openmotion.game.community.reactions` | `community.reactions` | `local` |
| `openmotion.game.community.followedTopics` | `community.followed-topics` | `local` |
| `openmotion.game.community.migrated` | `community.migrated` | `local` |
| `openmotion.game.community.openTab` | `community.open-tab` | `session` |
| `openmotion.game.community.openTarget` | `community.open-target` | `session` |
| `og.remix-flow.session.v3` | `remix.session.v3` | `session` |
| `og.remix-flow.session.v3:*` | `remix.session.v3:*` | `session` |
| `og.remix-flow.copies.v2` | `remix.copy.v2` | `local` |
| `og.remix-flow.copies.v2:*` | `remix.copy.v2:*` | `local` |
| `og.remix-flow.ai-themes.v1` | `remix.ai-themes.v1` | `local` |
| `og.remix-flow.ai-themes.v1:*` | `remix.ai-themes.v1:*` | `local` |
| `og.remix-flow.strip.v1` | `remix.strip.v1` | `local` |
| `opengame.share-guide.seen.v1` | `share-guide.seen.v1` | `local` |
| `opengame.build-wait.v1` | `build-wait.v1` | `local` |
| `opengame.build-wait.v1:*` | `build-wait.v1:*` | `local` |
| `om.superAgent.favoriteModels.v1` | `agent.favorite-models.v1` | `local` |
| `om.superAgent.agentMemory.v1` | `agent.memory.v1` | `local` |
| `openmotion.launchHostAgent` | `agent.launch-host` | `session` |
| `motion.super-agent.read-result.*` | `agent.read-result:*` | `local` |
| `motion.super-agent.viewed-presentation.*` | `agent.viewed-presentation:*` | `session` |
| `om:sa-guest-send-draft` | `agent.guest-send-draft` | `session` |
| `motion.super-agent.viewer-choice.*` | `agent.viewer-choice:*` | `session` |

Motion owns the original sidebar, instructions and Studio preferences claims. Game uses separate runtime keys for those preferences. The mount hydrates new receipt keys as the task list grows for each account. Pending or failed writes activate the leave guard. A failed write blocks navigation and shows a save error in the Game root. The next leave request retries failed storage writes. Successful writes release the guard when no other edits are pending.

Remix stores sessions in `sessionStorage` and copies and AI themes in `localStorage`. Cloud diskless mode adds `:<scope>` to all three keys. Build wait uses `localStorage` and adds `:<owner>` in cloud diskless mode when an owner is available. [Remix keys and storage](../studio/src/motion/game/gameSkins.ts) · [Remix scope](../studio/src/motion/game/remixSaveQueue.ts) · [Build wait key](../studio/src/super-agent/buildWaitStore.ts) · [Build wait storage](../studio/src/super-agent/buildWaitStore.ts)

Super Agent stores the launch host cache and viewed presentation receipts in `sessionStorage`. [Launch host cache](../studio/src/super-agent/launchHost.ts) · [Viewed presentation receipts](../studio/src/super-agent/SuperAgentWorkspace.tsx)

Super Agent uses `__opengame_publish_bg__:` as the title prefix for background publish chats. [Publish chat title](../studio/src/super-agent/gamePublish/gamePublishStore.ts) · [Title detection](../studio/src/super-agent/superAgentClient.ts)
