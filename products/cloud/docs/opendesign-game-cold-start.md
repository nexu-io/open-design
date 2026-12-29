# Game cold start and mount diagnostics

## Mounted Game with on-demand editor plugins

The comparison uses the complete `pilot/mfe` integration at `ad5d1abbd` and the same signed-out Chromium probe on both builds. The earlier A–F measurements below describe a different combination of changes.

| Gzip bytes | Before | After | Change |
| --- | ---: | ---: | ---: |
| Static entry and its dependencies | 40,274 | 42,285 | +2,011 |
| Cold home, three independent launches | 965,250 each | 148,386 each | −816,864 |
| All of dist excluding maps | 1,441,678 | 1,446,675 | +4,997 |

The first visible editor fits the temporary 196,608-byte registration by 48,222 bytes. It exceeds 102,400 bytes by 45,986. The full package fits the 2,000,000-byte ceiling.

The bare home route mounts Lexical with text entry, history, multiline input and paste. Focus and ordinary typing stay on that path. A mention, slash command, attachment, send, More options or Explore loads the workspace, including its command plugin, rich mention UI and copy/cut handlers. Both surfaces use the same editor instance and undo history. The transition waits for composition to finish. Direct links and validated return intents open the full workspace. An unavailable session offers retry and keeps the draft local.

Use the pack and probe commands under [Inputs and method](#inputs-and-method) with this branch. Each fresh Chromium 159.0.8154.6 process requested 14 product files through the first visible editor plus two animation frames. The local HTTP fixture counts level 9 gzip and excludes shell peers and service responses. Run the probe separately with `--missing-session` or `--degraded-session` to exercise retry. These measurements cover the root route with a fake shell. They do not measure network latency or the cost of a direct link.

If loading the workspace fails after a file paste, retrying Send waits for the retained files. A failed or incomplete upload or a user edit cancels automatic submission. Successful uploads extend the queued prompt with their attachment mentions.

Both dev-runtime 0.1.0-alpha.3 and the CLI built from [od-platform `0b5c9e60e`](https://github.com/nexu-io/od-platform/tree/0b5c9e60ecaa3c15c7f3b4d9364e9e0688f5db82) passed `register --check` and `check --tier L2` on the same unpacked archive. Each route passed 18 checks with one warning for the shared Lexical listener. The worker recorded 2 offline GET attempts on home, 14 on explore and 16 each on edit and play across two mounts. Home requested only runtime configuration. Both CLIs allowed loading with optional models missing and session and billing degraded.

## Historical A–F integration with the split composer and alpha.4

**L2 and registration passed on platform main.** The published dev-runtime 0.1.0-alpha.2 still reports two teardown failures per route on the same archive. All four mounts returned a handle. Editor and play now complete their checks without the late `Game host is not mounted` error. The [individual packaging candidate](opendesign-game-checks.md) has a different dependency graph.

| Measurement | Gzip bytes | Limit | Result |
| --- | ---: | ---: | --- |
| Static entry, preloads, imports and CSS | 38,308 | 102,400 | Pass |
| Cold mount through visible input | 148,905 | 196,608 | Pass under the temporary allowance |
| Entire dist excluding maps | 1,403,583 | 2,000,000 | Pass |

Cold startup saved 760,682 bytes against the [pre-split baseline](#measured-baseline-before-splitting-the-composer). It fits the temporary allowance by 47,703 bytes and needs a further 46,505 bytes of savings before lane acceptance. The static checker used the registered 196,608-byte limit. Its static total also fits the normal limit. The 106,584-byte shared JavaScript chunk includes the Lexical editor.

### Inputs and method

The local integration at `d663b92e5` started from `pilot/mfe` at `b9c747c1b`. It combined A #1131 `fb756f068`, B #1123 `4c261f63d`, C #1127 `cc8604a5d`, D #1129 `963c191a3`, E #1132 `bf6b63e47` and F #1128 `019da51f7`, then applied the local composer split `773db8654` and #1136 `63fc1cfbd`. Both remix callers use C's deduplicated on-demand loader. The build retains the media, locale, audit and scoped stylesheet plugins. G #1126 was inspected separately and is outside this integration.

Node 26.11.1 ran `npm ci --prefix packages/game` and `npm run test:game` with all 172 tests passing. The recheck used [od-platform at `af2111c59`](https://github.com/nexu-io/od-platform/tree/af2111c596e267647fa8c148e7e166cb9c97cb50) for registration and the same contracts and shell-sdk 0.1.0-alpha.4 as #1136. The squash at `9e0c98fc1` has the same tree as `63fc1cfbd`. A now includes that squash at `4ccaef35c`. Rebuilding the integrated candidate reproduced the exact tarball integrity below. Set `OD_PLATFORM` to that checkout and run from the integrated repository root.

~~~sh
candidate=$(mktemp -d "$TMPDIR/game-combined.XXXXXX")
npm pack ./packages/game/out/npm --pack-destination "$candidate" --json
tar -xzf "$candidate"/*.tgz -C "$candidate"
ln -s "$PWD/packages/game/node_modules" "$candidate/node_modules"
cli="$PWD/packages/game/node_modules/.bin/od-app"
(cd "$candidate/package" && "$cli" check --manifest open-design.json --tier L2)
(cd "$candidate/package" && "$cli" register --manifest open-design.json --platform "$OD_PLATFORM" --check)
for run in 1 2 3; do
  node packages/game/fixtures/cold-mount.mjs "$candidate/package"
done
~~~

Three fresh Chromium 159.0.8154.6 launches each requested 11 product files totaling 148,905 gzip bytes through the first visible editor plus two animation frames. The local HTTP probe uses level 9 gzip, a signed-out fake bridge and shell-provided peers. It excludes shell bytes and backend data. Multiline typing loaded no workspace chunk. Enter transferred the draft to the workspace, requested sign-in once and left no bridge subscriptions after unmount. This measures the root route locally. Saved login drafts and direct project links load the full workspace.

### Options for the 102,400-byte cold budget

These are planning estimates for a signed-out home visit. The measured 148,905 bytes include 106,584 bytes in `models-C2MNm6Jg.js`. Grouping the emitted modules by source marker and recompressing at gzip level 9 leaves about 23,407 bytes in that chunk after excluding Lexical, its bindings, signals, the editor and handoff helpers. This gives a 65,728-byte starting estimate before adding the replacement input, transfer logic and styles. Bundling and compression can change the savings. The plugin-only option was subsequently measured on the integrated branch above.

| Option | Estimated cold gzip bytes | Input behavior and trade-offs | Effort including tests |
| --- | ---: | --- | --- |
| Keep a lightweight multiline input for ordinary typing (recommended) | 70,000–78,000 | Keep native IME, undo, text paste, selection and a stable accessible name through focus and typing. Load the rich composer for an attachment, rich paste, `@` or submission. Capture files and text during the paste event, queue the mention and transfer the current draft and selection after composition ends. Announce loading and restore focus. The first advanced action can pause and undo history may reset on transfer. | 3–5 engineer-days, medium risk |
| Upgrade on deliberate focus or first input | 72,000–82,000 before focus, roughly 149,000–160,000 after upgrade | Accept typing and plain paste immediately. Buffer files and pending mentions. Restore the latest draft and caret only after IME composition ends. Replacing the focused node can interrupt screen readers, mobile keyboards and undo. Autofocus can erase the saving. | 4–6 engineer-days, medium to high risk |
| Keep Lexical and defer only plugins | 137,000–146,000 | Keep focus, IME, undo, draft restoration and accessibility behavior. Defer mention lookup and rich clipboard processing, buffering the first trigger. Even removing all bindings and composer wrappers while retaining the core gives an optimistic 133,361 bytes. This alone misses the target. | 2–3 engineer-days, low to medium interaction risk |

For the first two options, split the eager `ComposerPromptEditor` import in `packages/game/src/GameHome.tsx` and move `createEmptyHistoryState` in `studio/src/super-agent/ComposerHandoff.ts` behind the same boundary. Preserve draft ownership across sign-in and keep the direct workspace path for saved drafts in `App.tsx`. A failed download must leave the draft editable. Test three cold launches, immediate typing and focus, composition, paste, keyboard mentions, screen reader focus, sign-in recovery and single submission under slow or failed loading. Record the first advanced action's latency and bytes separately.

### L2 route results

**Both checker fixes shipped in dev-runtime 0.1.0-alpha.3.** Build the CLI from the platform checkout above and repeat both checks on the same extracted archive.

~~~sh
(
  cd "$OD_PLATFORM" &&
  pnpm install --frozen-lockfile &&
  pnpm --filter @opendesignai/contracts build &&
  pnpm --filter @opendesignai/shell-sdk build &&
  pnpm --filter @opendesignai/dev-runtime build
)
main_cli="$OD_PLATFORM/packages/dev-runtime/dist/od-app.js"
(cd "$candidate/package" && node "$main_cli" check --manifest open-design.json --tier L2)
(cd "$candidate/package" && node "$main_cli" register --manifest open-design.json --platform "$OD_PLATFORM" --check)
~~~

At `af2111c596e267647fa8c148e7e166cb9c97cb50`, both commands exited 0. Registration passed schema and conflict checks. Each isolated route reported 18 passing checks, one first-mount Lexical warning and zero blocking failures. Timer cleanup, listener growth and remount checks passed. Home, explore, editor and play recorded 2, 14, 16 and 16 network diagnostics respectively. The development shell still produced the [capability warning](#what-the-negotiation-warning-means). The main build retained the alpha.2 version string, so use its commit to distinguish it from the published package.

**Published dev-runtime 0.1.0-alpha.2.** Each of home, explore, editor and play passed 15 of 17 assertions including `mount.handle`. The failures were `unmount.releases-listeners` and `unmount.releases-timers`. In a separate diagnostic run the same worker received an immediate local HTTP 503 from a fetch stub. All four timer failures disappeared and the listener failures remained. The results below use the unmodified published worker. See [platform fixes](#remaining-lifecycle-checks).

<details>
<summary>Published alpha.2 CLI and Chromium results</summary>

```json
{
  "integrity": "sha512-ipuCkOHZ6+n+yxYT/8Ww7CRdsYe5M/wmhOAgQdzTEfSKb5S7cyO55C0POsakPhAYesKmiQioht7/fLgdVW7+Og==",
  "check": {
    "exit": 1,
    "ok": false,
    "tier": "L2",
    "schema": "pass",
    "boundary": "pass",
    "css": "pass",
    "negotiation": {
      "load": true,
      "outcome": "load",
      "missingRequired": [],
      "missingOptional": [
        "models@1"
      ],
      "degraded": [
        "session@1",
        "billing@1"
      ],
      "ignoredFields": [],
      "ignoredHostCapabilities": [
        "campaigns@1",
        "events@1"
      ],
      "problems": []
    },
    "artifact": {
      "gzipBytes": 38308,
      "budget": 196608,
      "totalGzipBytes": 1403583,
      "totalBudget": 2000000,
      "scope": "entry, preloads, static imports and CSS"
    },
    "routes": [
      {
        "route": "/studios/game",
        "passed": 15,
        "failed": [
          "unmount.releases-listeners",
          "unmount.releases-timers"
        ]
      },
      {
        "route": "/studios/game/explore",
        "passed": 15,
        "failed": [
          "unmount.releases-listeners",
          "unmount.releases-timers"
        ]
      },
      {
        "route": "/studios/game/editor/catch-goose-3d",
        "passed": 15,
        "failed": [
          "unmount.releases-listeners",
          "unmount.releases-timers"
        ]
      },
      {
        "route": "/studios/game/play/catch-goose-3d",
        "passed": 15,
        "failed": [
          "unmount.releases-listeners",
          "unmount.releases-timers"
        ]
      }
    ]
  },
  "register": {
    "exit": 0,
    "schema": "pass",
    "conflicts": "pass",
    "product": "game"
  },
  "coldGzipBytesByRun": [
    148905,
    148905,
    148905
  ]
}
```

</details>

### What the negotiation warning means

The checker reads the development shell's advertised capabilities. It permits loading when every required major version is offered. An absent optional capability and a degraded offer both produce guidance to check `serviceUrl` and `services.product` for backend-dependent capabilities. A degraded offer remains callable and the SDK reports it as available. This warning does not fail the route assertions. The mount worker uses a separate fake host, so we also exercised these capability combinations in Chromium against the extracted package.

| Capability | Negotiation and observed behavior | Follow-up |
| --- | --- | --- |
| `models@1` | Optional and missing. The SDK returns no models client. The root still accepted input with no catalog calls or subscriptions. `host/api/models.ts` keeps Game model metadata for an absent, failed, unavailable or empty catalog. Ready entries annotate exact matches and remove explicitly disabled models. | F owns model fallback. The empty-catalog regression test passed. No model fix was indicated by this warning. The platform can supply the shared catalog when needed. |
| `session@1` | Required and offered as degraded. Removing it in the negotiation probe blocked loading with `missingRequired: ["session@1"]`. With a signed-out account, Enter requested sign-in once. With an unavailable account, `host/account/runtime.ts` returns an unknown auth hint and no owner. The cold composer still displayed Send. Enter retained the draft and made no sign-in request in the local fixture. | G should distinguish unavailable from authenticated in the send path, preserve the draft and gate account-dependent actions until recovery. The shell owns the required session offer. This probe had no live backend and does not establish that an authenticated request would succeed. |
| `billing@1` | Optional and offered as degraded. A signed-in user with `available: false` had no billing flow opened. `host/billing/summary.ts` blocks checkout without an available summary. `GameWorkspace.tsx` gates subscription settings on the advertised capability. With billing removed entirely, A–F hid the subscription callback but still attempted `summaryChanged` and `getSummary`. | G should retain the `billingEnabled` guard from #1126 (`548cb0f0d`) when integrating and verify that offers with unusable summaries hide billing-only actions until recovery. F's capability guard alone cannot distinguish a degraded offer from a usable summary. |

All four loaded browser scenarios released their subscriptions and produced no page errors. The signed-in probes opened workspace options. They did not perform a purchase or use an external account.

## Earlier split before the dependency and deep-link updates

The local A–F split at `773db8654` reached the first usable input in **148,685 gzip bytes**. It saves 760,902 bytes against the [earlier baseline](#measured-baseline-before-splitting-the-composer). It leaves 47,923 bytes under the temporary allowance and needs another 46,285 bytes of savings before lane acceptance. The [individual packaging candidate](opendesign-game-checks.md) excludes the split.

| Measurement | Gzip bytes | Limit | Result |
| --- | ---: | ---: | --- |
| Static entry, preloads, imports and CSS | 38,099 | 102,400 | Pass |
| Cold mount through visible input | 148,685 | 196,608 | Pass under temporary allowance |
| Entire dist excluding maps | 1,393,254 | 2,000,000 | Pass |

The root route loads the shared Lexical composer. Its shared JavaScript chunk accounts for 106,575 bytes. Ordinary typing stays in the composer. Submission, attachments, mentions and discovery load the workspace with the existing draft and undo history. Deep links and saved sign-in drafts still open the full workspace. These measurements cover a fresh guest visit to the root route.

### Unpacked CLI results

Both commands exited 1 with the same two shared dependency errors. The Game peers pin contracts and shell-sdk to alpha.3 while the published checker and platform require alpha.4. Neither command reported an alias, source, CSS or budget error. The L2 check stopped before negotiation and route execution.

Use Node 26.11.1, `OD_PLATFORM` at `293119b4847426f60ca6b7a7a11c21d3b8b9f76b` and the published `od-app` from `@opendesignai/dev-runtime@0.1.0-alpha.2` on `PATH`. Build from the local split revision, unpack and link the installed peers as in the [baseline procedure](#reproduce-the-earlier-baseline). Run both commands in the extracted `package/` directory.

~~~sh
od-app check --manifest open-design.json --tier L2
od-app register --manifest open-design.json --platform "$OD_PLATFORM" --check
~~~

The split probe measured three fresh Chromium launches using the same local HTTP and gzip accounting as the baseline. It checked that no workspace chunk was requested before input, then typed two lines and verified that Enter preserved the draft, triggered exactly one sign-in request and released subscriptions on unmount. The report preserves the complete CLI output and one representative request list.

<details>
<summary>Split package verification JSON</summary>

```json
{
  "package": "@opendesignai/game@0.1.0-alpha.2",
  "archiveBytes": 3234420,
  "sourceCount": 474,
  "integrity": "sha512-Wlt7c5seVgoLG/2RXmyWjq8ERWfy7ZDa6xv5qGrISmE7jb7uIuKEnjwEGu2GFBQLhjsNEd6J9wo1LTWJbq6/Gw==",
  "devRuntime": "0.1.0-alpha.2",
  "platform": "293119b4847426f60ca6b7a7a11c21d3b8b9f76b",
  "contracts": "0.1.0-alpha.3",
  "shellSdk": "0.1.0-alpha.3",
  "check": {
    "status": 1,
    "stdout": "",
    "stderr": "od-app: shared package range mismatch: @opendesignai/contracts\nshared package range mismatch: @opendesignai/shell-sdk\ngame: first load 38099, dist 1393254 gzip bytes\n"
  },
  "register": {
    "status": 1,
    "stdout": "",
    "stderr": "od-app: shared package range mismatch: @opendesignai/contracts\nshared package range mismatch: @opendesignai/shell-sdk\ngame: first load 38099, dist 1393254 gzip bytes\n"
  },
  "coldGzipBytesByRun": [
    148685,
    148685,
    148685
  ],
  "cold": {
    "chromium": "159.0.8154.6",
    "route": "/studios/game",
    "requests": [
      {
        "path": "/dist/App.js",
        "gzipBytes": 7445
      },
      {
        "path": "/dist/routes-BwzVBjxL.js",
        "gzipBytes": 4766
      },
      {
        "path": "/dist/binding-DvMMK2c6.js",
        "gzipBytes": 289
      },
      {
        "path": "/dist/context-CSvE9oaP.js",
        "gzipBytes": 204
      },
      {
        "path": "/dist/signIn-DNGgqNqo.js",
        "gzipBytes": 1034
      },
      {
        "path": "/dist/account-plan-ToVdaRlm.js",
        "gzipBytes": 170
      },
      {
        "path": "/dist/provider-VperMB0C.js",
        "gzipBytes": 23966
      },
      {
        "path": "/dist/App.css",
        "gzipBytes": 225
      },
      {
        "path": "/dist/GameHome-CEyM7LK-.js",
        "gzipBytes": 1826
      },
      {
        "path": "/dist/models-XZdvoxKh.js",
        "gzipBytes": 106575
      },
      {
        "path": "/dist/GameHome.css",
        "gzipBytes": 2185
      }
    ],
    "coldGzipBytes": 148685,
    "guestSubmit": "pass"
  }
}
```

</details>

### Isolated alpha.4 compatibility assessment

Two temporary source copies aligned the contracts and shell-sdk development and peer pins, the lockfile and the manifest schema URL to alpha.4. Both used the published dev-runtime alpha.2. The packaging PR keeps Game's direct dependencies at alpha.3. The new checker installs its own nested contracts alpha.4.

| Temporary build | Static gzip | Cold gzip, one run | Total gzip | L2 check | Registration dry run |
| --- | ---: | ---: | ---: | --- | --- |
| Packaging candidate | 138,911 | 8,480,264 | 12,895,134 | Failed CSS and total budget | Same failures |
| A–F plus split | 38,100 | 148,690 | 1,393,267 | Failed lifecycle | Passed schema and conflicts |

The split passed schema, boundary, CSS and both budgets. Negotiation allowed loading with no missing required capability. It warned about missing optional `models@1` and degraded `session@1` and `billing@1` in the development shell. Home and explore passed `mount.handle` and failed `unmount.releases-listeners` and `unmount.releases-timers`. Editor and play exited with `Game host is not mounted` before returning individual assertions. See [remaining lifecycle checks](#remaining-lifecycle-checks).

The public contract types, manifest schema and SDK declarations match alpha.3. The testing entry adds `scanCss`. The SDK shares release mismatch state across copies and supports the shell asset prefix for feature requests and events. No Game bridge field changes were needed. Both temporary builds passed type checking and their respective 150 and 162 Game tests. The refreshed integration above includes the separate shared dependency update in #1136.

## Measured baseline before splitting the composer

The combined Game candidate takes **909,587 gzip bytes** to reach a visible composer. It needs to shed 712,979 bytes to fit the temporary allowance and 807,187 bytes to reach the normal limit. The entry dynamically imports the whole workspace before rendering any route. That import and its CSS account for most of the gap between the static check and a usable first screen.

| Measurement | Gzip bytes | Limit | Result |
| --- | ---: | ---: | --- |
| Entry, preloads, static imports and CSS | 37,949 | 102,400 | Pass |
| Cold mount through visible input | 909,587 | 196,608 | Over budget |
| Entire dist excluding maps | 1,385,123 | 2,000,000 | Pass |

This is a local integration measurement of A #1131 at `7942bc4d5`, B #1123 at `fff046aee`, C #1127 at `8bef3c88e`, D #1129 at `b1076b4fa`, E #1132 at `b881aa2a3` and F #1128 at `83f5e6f10`. The integration used C's deduplicated on-demand briefs in both remix paths, F's lifecycle and bridge, B's media plugins, C's locale plugin, D's separate preview and E's split styles. The [individual packaging candidate](opendesign-game-checks.md) has different sizes.

### Reproduce the earlier baseline

Use Node 26.11.1, installed release dependencies and Playwright Chromium. Start at the repository root with the six changes combined. Set `OD_PLATFORM` to a prepared platform checkout at `cf3a316d24fdb367b0d5d92a2d9174512107ea0b` with dev-runtime dependencies and shell metadata. This source revision supplies the split-budget checker. The baseline used dev-runtime 0.1.0-alpha.1, which failed its older CSS check. The Game package version 0.1.0-alpha.2 is independent of the checker version.

~~~sh
npm run build:game
candidate=$(mktemp -d "$TMPDIR/game-cold.XXXXXX")
npm pack ./packages/game/out/npm --pack-destination "$candidate" --json
tar -xzf "$candidate"/*.tgz -C "$candidate"
ln -s "$PWD/packages/game/node_modules" "$candidate/node_modules"
for run in 1 2 3; do
  node packages/game/fixtures/cold-mount.mjs "$candidate/package"
done
node --input-type=module - "$candidate/package" "$OD_PLATFORM" <<'JS'
import { resolve } from "node:path";
const [root, platform] = process.argv.slice(2);
const { inspectApp } = await import(resolve(platform, "packages/dev-runtime/src/cli/check.ts"));
const { artifact } = await inspectApp(resolve(root, "open-design.json"), "L2", 102400);
console.log(artifact.gzipBytes, artifact.totalGzipBytes);
JS
~~~

The [cold mount probe](../packages/game/fixtures/cold-mount.mjs) ran three fresh Chromium 159.0.8154.6 launches at the default viewport without throttling. Each run requested the same 11 files. The local HTTP server uses gzip level 9 and the fake host supplies shared peers. The probe blocks outside requests and service workers. It counts requested Game distribution bodies through the first visible editable field in the Super Agent surface plus two animation frames. Shell code, HTTP headers, external services and signed-in data are outside this local measurement. Recheck on the composed release before acceptance.

## Ten largest cold requests before splitting the composer

| File | Gzip bytes | Main contributors |
| --- | ---: | --- |
| GameWorkspace-xL0QK50D.js | 790,479 | Super Agent, Lexical, controls, game catalog and metadata, tracking and icons |
| GameWorkspace.css | 80,874 | Super Agent rules, game and gallery styles, Tailwind utilities and theme |
| provider-BbzzjNdv.js | 23,968 | Locale startup messages, reverse index, versions, manifest, pack loader and provider |
| App.js | 7,277 | Mount, disposal, storage, session, API and billing summary |
| i18n-MU6DP6Zl.js | 4,782 | SHA-256, routes, storage keys and cache, tracking and portal context |
| signIn-DNGgqNqo.js | 1,034 | Sign-in and return route |
| binding-DvMMK2c6.js | 289 | Bind, look up and release the Game host |
| rolldown-runtime-Bd3HiQQQ.js | 285 | Module interoperability |
| App.css | 225 | Product root, viewport and theme variables |
| context-CSvE9oaP.js | 204 | Game host React context and hook |

The remaining 170 bytes are account-plan classification. The separate GameCommunityFeed, ArtifactBrowserPane, SimpleMarkdown and ExecutionTimeline chunks were already absent from the cold trace.

### Inside the workspace

The following shares use Rolldown module `renderedLength` grouped by source path and normalized within GameWorkspace. They describe relative module size before final compression. The analysis used a second in-memory Vite build with hidden source maps and verified matching emitted JavaScript against the corresponding release. This breakdown predates the candidate version bump, which changed the workspace by one gzip byte.

| Group | Share | Largest contributors |
| --- | ---: | --- |
| UI dependencies and other libraries | 17.3% | Base UI, cn, Floating UI and ODUI |
| Super Agent core | 17.2% | SuperAgentWorkspace, ConversationStream, client, publishing and sidebar |
| Shared logic and data | 16.0% | Campaign references, tags, tools and generation options |
| Composer controls and discovery | 11.8% | ModeComposerControls, ModeResourceShowcase, mentions, models and starters |
| Studio and game surfaces | 10.8% | Trend board, leaderboards, catalog, trial play and templates |
| Lexical | 7.8% | Editor core, React bindings, history and clipboard |
| Repository media index | 6.5% | 810 paths, hashes and release URLs |
| Design system | 4.9% | Remix paths, provider marks and loading assets |
| Tracking | 4.4% | Events, tool fields and v2 contracts |
| Other | 3.3% | GameWorkspace, bridge adapters and UI helpers |

The repository media index contributes about 50,957 gzip bytes in an offline recompression comparison with the literal replaced by an empty object. Inline data URLs account for only about 215 raw JS bytes and 362 raw CSS bytes. Of 686,643 raw workspace CSS bytes, roughly 467 KB match Super Agent selectors, 122 KB match game, gallery, remix or trend selectors and 30 KB belong to utilities. These are approximate groups by first matching top-level rule. The virtual locale catalog alone compresses to about 19,909 bytes.

## Original split estimates

These are working estimates for successive steps. Shared dependencies and compression change when moving a module. Measure each step from the actual package and count each dependency once.

| Step | Estimated net saving | Estimated remaining | Implementation and overlap |
| --- | ---: | ---: | --- |
| Route the home composer separately | 300,000 B | 609,587 B | In `packages/game/src/App.tsx` and `GameWorkspace.tsx`, load the full workspace for deep links, submissions and history. Reuse a draft and input within `studio/src/super-agent/`. Move heavy actions in `SuperAgentWorkspace.tsx`, `ConversationStream.tsx` and `ModeComposerControls.tsx` behind demand. Coordinate lifecycle with F, session and return flow with G, preview with D. |
| Defer discovery and preview indexes | 210,000 B | 399,587 B | Split `ModeResourceShowcase.tsx`, `studioPromptStarters.ts`, `motion/game/gameCatalog.ts`, `gameCatalogRuntime.ts`, `gamePreviewUrl.ts` and `motion/model-hubs/fableCollection.ts`. Remove eager references to the same catalog. B owns media, C community and locale data, F remix. |
| Defer advanced controls and metadata | 155,000 B | 244,587 B | Load `AgentModelPicker.tsx`, `ComposerMentionMenu.tsx`, extended tool definitions and full icon tables when opened. Keep first-screen events on the bridge with unchanged fields and deduplication. Coordinate B, F, G and H on icons, capabilities and `tracking/events.ts`. |
| Split workspace styles | 65,000 B | 179,587 B | E owns `packages/game/src/game.css`, `studio/src/super-agent/superAgent.css` and `studio/src/motion/game/gameStudio.css`. Keep input, focus, feedback and geometry immediately available. Load the other styles with their consumers. |

The temporary target leaves roughly 126 KB of extra JS and 16 KB of CSS above the entry. To approach the normal target, a shared plain-text input with on-demand rich editing could save another 75–82 KB. C could move noncurrent locale metadata and reverse lookup data out of `src/locales/plugin.ts` for a further 10–15 KB. The resulting estimate is 82,587–94,587 bytes. Changes to visible controls or input behavior require design and product review.

Verify real typing, paste, IME composition, selection, undo, mentions, submission, sign-in return and retained drafts. Defer idle work until the input is usable. A split probe should verify user actions and the absence of premature heavy requests in place of requiring an initial GameWorkspace transfer. Test direct editor and player links independently.

## Reproduce the mount failure

Use the individual A package for the failing case and the combined package for the control. After packing and extracting as above, run the route worker directly so that unrelated static failures do not mask lifecycle checks.

~~~sh
node --input-type=module - "$candidate/package" "$OD_PLATFORM" <<'JS'
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { once } from "node:events";
const [root, platform] = process.argv.slice(2);
const read = name => JSON.parse(readFileSync(resolve(root, name), "utf8"));
const manifest = read("open-design.json");
const entry = resolve(root, "dist/App.js");
for (const route of read("product.json").smoke.routes) {
  const worker = new Worker(resolve(platform, "packages/dev-runtime/src/cli/mount-route.ts"),
    { workerData: { manifest, entry, route }, execArgv: [] });
  try {
    const [report] = await once(worker, "message");
    console.log(route, report.checks.filter(c => c.id === "mount.handle" || c.status === "fail"));
  } catch (error) {
    console.log(route, error.message);
  } finally {
    await worker.terminate();
  }
}
JS
~~~

The A package fails `mount.handle` on home, explore, editor and play. In `contracts/src/testing/check-product.ts`, both a rejected mount and a missing `unmount()` method lead to this check. Logging the original rejection before the worker drops the message shows the following stack.

~~~
mount failed: Unsupported Game resource
  at Object.request (dist/App.js:471:134)
  at M (dist/briefs-UAc_p3eV.js:286:22)
  at N (dist/briefs-UAc_p3eV.js:297:15)
  at Module.U (dist/App.js:597:30)
~~~

The worker imports the entry through a file URL. In A, [App.tsx](../packages/game/src/App.tsx) awaits [community briefs](../packages/game/src/host/chrome/briefs.ts) before importing the workspace. Resolving the JSON relative to the module creates a file URL. The [resource client](../packages/game/src/host/api/index.ts) rejects that protocol before a handle can be returned. Keep that restriction. With the same fake bridge, starting [serveRelease](../packages/game/fixtures/release.mjs) on the extracted dist before loading the entry gives the modules HTTP URLs and serves the JSON. All four calls return a handle with `unmount()`. C and F delay this read until remix, so the original file worker also receives a valid handle.

### Remaining lifecycle checks

- **F, late lookup fixed in the refreshed integration.** #1128 contains `331d189ac`, which checks cancellation before evaluating the lookup fallback in both promise paths in `studio/src/super-agent/SuperAgentWorkspace.tsx`. Both deep links now return individual assertion results without reading the released host.
- **Lexical, fixed in dev-runtime 0.1.0-alpha.3.** The first composer registers one window capture listener for `textInput` in Lexical 0.53.0 `initTextEntryListener`. The five-mount test in `packages/game/package.test.mjs` verifies reuse. Leave this singleton attached. Removing it can break input method composition because Lexical retains module-level initialization state. [od-platform #321](https://github.com/nexu-io/od-platform/pull/321) landed at `293119b48` after the published alpha.2 build. It warns only for a single window capture listener added during the first mount cycle. Additional listeners on subsequent cycles still fail. The split also exercises three cold-to-workspace cycles with the same listener.
- **Network timers, fixed in dev-runtime 0.1.0-alpha.3.** The earlier home and explore probes identified a 499 ms timeout from Node Undici `setupConnectTimeout` and `FastTimer.refresh`. Returning an immediate local 503 from the worker fetch fixture removes the timer finding and the late lookup race, leaving the Lexical finding on all four routes. [od-platform #320](https://github.com/nexu-io/od-platform/pull/320) landed at `af2111c59`. The worker intercepts fetch, XHR, WebSocket, EventSource and beacon traffic locally and records diagnostics. Product timers left after unmount still fail. The split tests abort in-flight home requests and verify that late responses cause no decoding, callbacks or new timers.

The [published checker verification](opendesign-game-checks.md#platform-alpha5-verification) covers all four routes with both fixes.
