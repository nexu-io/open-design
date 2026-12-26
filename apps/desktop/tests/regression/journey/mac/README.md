# OpenDesign Mac installer journey

Use a fresh macOS desktop session on a hosted runner, with a working default browser and Finder window capture. Run the two native architectures separately. Build the workspace with the pinned Node and pnpm versions first. Use only a trusted internal build from this run or release-provided inputs.

```sh
d=apps/desktop/tests/regression/journey/mac
node "$d/expected.mjs" --out "$PLAN"
node "$d/run.mjs" --out "$RESULTS" --commit "$SHA" --shard 1/1 \
  --dmg "$IMAGE" --electron "$STOCK_ELECTRON"
node --test "$d/checks.test.mjs"
```

- The standalone plan contains both architectures. Add `--platform darwin-arm64` or `--platform darwin-x64` to generate a single platform. Each run also writes the native plan before mounting. Pass either the combined plan or the two separate plans to the report. There are no excluded combinations.
- Only shard 1 runs the chain. Use a separate results directory per runner. Reuse it only for retries of the same input and SHA. Attempts append to `results.jsonl` with separate screenshot directories. Always upload results, including on nonzero exit. The report gate evaluates blocked and missing cases.
- For automation the equivalent environment variables are `OD_MAC_DMG`, `OD_MAC_ELECTRON` and `OD_MAC_SHA256`. Use the verified stock Electron executable from the same build's runtime ZIP for the test host. The DMG can be created with the repository's existing rehearsal buildDmg helper using the internal build payload and an empty seal callback. No release channel is involved.
- For a signed release add `--sha256 "$EXPECTED_SHA256"` from the independently supplied release metadata. The digest is checked before mounting. To test a beta upgrade add `--new-zip "$NEW_ZIP" --new-version "$NEW_VERSION"`. The local adapter rehearsal uses the existing loopback fixture and requires a newer same-architecture beta. The production updater verifies both bundles, their team, notarization and the rollback record. No feed configuration is changed. Without a signed pair the upgrade remains blocked.

## Signed release inputs

Use a fresh destination per path. Check each download against the exact filename in its public release SHA256SUMS. The runner checks the supplied digests again before mounting. The commit identifies the starting release. Record the target tag and commit with the report.

```sh
node "$d/expected.mjs" --mode replace --out "$PAIR_PLAN"
node "$d/run.mjs" --out "$PAIR_RESULTS" --commit "$OLD_SHA" --shard 1/1 \
  --dmg "$OLD_DMG" --sha256 "$OLD_DIGEST" --old-version 1.0.0-beta.2 \
  --new-dmg "$NEW_DMG" --new-sha256 "$NEW_DIGEST" --new-version 1.0.0-beta.3

node "$d/expected.mjs" --mode feed --platform darwin-x64 --out "$FEED_PLAN"
node "$d/run.mjs" --out "$FEED_RESULTS" --commit "$OLD_SHA" --shard 1/1 \
  --dmg "$OLD_DMG" --sha256 "$OLD_DIGEST" --old-version 1.0.0-beta.2 \
  --online-version 1.0.0-beta.3
```

Both modes run only the signed installation chain. They require the correct team, bundle ID, app version, architecture, deep signature validation and system assessment. They never start the editor fixture. Replacement moves the previous temporary copy aside before copying the verified app into the same location. The explicit online mode invokes the old installed bundle's updater modules under Node with their original pinned source and no transport override. It accepts only the requested version and checks the rollback record. This covers the updater adapter, not the graphical update timer, prompt or consent. Both paths restart the copied app with the same guest profile.

## Evidence boundaries

The installation, offline first window, offline restart with the same guest partition and removal use the real copied app. The internal build has only its ad-hoc seal. A signed app must pass system assessment. Only the reviewed offline entry (including its beta label variant) may launch. A different entry stays blocked.

The packaged offline probe quits after its first frame. For internal builds only, a separate stock Electron host imports the installed modules with its own profile. This section has Electron evidence. A local browser handoff uses the actual default browser and application callback. Identity exchange, project catalog, generation and file choices are fixtures. The network test closes all connections and stops the loopback listener. A third project receives a genuine Chromium connection refusal. Its three scheduled retries must finish before the server reopens, so they cannot mask a broken manual retry. A left click on the recovery page must produce exactly one request for the original project and a usable editor. A failed manual retry is recorded without ending the remaining checks. Chromium writes the actual bytes. The image stress test enables Electron accessibility and opens twelve native menus. Screenshots capture the renderer after the menu closes. The continuation test reopens the recent project through the desktop API and reads the saved draft from the shell store in a second process. The fixture supplies editor save and restore bindings. It does not validate the cloud editor or an OS-level network outage.

## Manual checklist for blocked builds

Use an authorized isolated test environment only. Keep a step blocked when the build cannot reach a non-production service through its normal configuration. Do not change certificates, privileges, source allowlists or the release feed.

1. Open the supplied image, copy OpenDesign into an empty test folder, detach the volume and open the copy. Verify the first window, version and expected app identity.
2. Sign in via the default browser using the approved test identity. Confirm focus returns. Open a project, type a unique draft, submit one fixture job and verify one result. Download it and choose Save Image As from the context menu. Compare both files with the fixture.
3. Edit a second project in a new window. Disconnect the test network, reconnect, then expire the test session and sign in again. Confirm both windows retain their own project and unsent text. With accessibility enabled, right-click the image twelve times and confirm the menu and editor still respond.
4. Run the signed pair rehearsal above. Verify the new version and rollback copy. Quit, reopen and continue the previous project. Check draft contents. Remove only the test copy and its isolated profile. Capture each result without browser parameters, paths or identities.
