# Local in-place upgrade demo (macOS arm64)

This is an explicit, separate demo build. It does **not** run the normal
packaged entry, web/daemon, updater, release feed, or a real installed app.
The old activity window represents the old client's project home using
generated sample projects. It is not a production migration integration.

## Run

1. Start a **local** Motion migration-demo receiver on
   `http://127.0.0.1:4173` with its isolated synthetic database and build its
   local Next arm64 signed demo ZIP.
2. Serve only that ZIP on a loopback HTTP endpoint. Pin its SHA512 hex digest
   (obtain it from the verified local build, not the download response).
3. In the repository run:

   ```sh
   pnpm --filter @open-design/desktop migration-demo:build \
     http://127.0.0.1:43520/next.zip "$NEXT_SHA512"
   ```

   The final line prints a new disposable root. Both the fake installed slot
   and separate recovery program are under this root; the Next demo profile
   is a second newly created OS temporary directory.
4. Run the root's `Open Current.command`. In the activity choose one or
   both compatible projects or select **upgrade only**. Before confirmation,
   the synthetic ZIP manifests have already been generated in the fixture;
   no project contents leave the process before consent.
5. The helper downloads and verifies the Next ZIP, pairs the independently
   launched Next session against the local server (mock dev identity through
   Next's auth handoff), uploads only the confirmed ZIPs, waits for the cloud
   receipt, closes the old demo window, and replaces the fake slot. Next
   starts from that exact slot and the helper validates its readiness receipt.
   The local preference-aware Next demo additionally applies a narrow
   locale/theme projection to its own disposable Studio profile before
   readiness. Use the matching demo package, not an older demo ZIP.
6. Close Next and use `Open Current.command` to reopen it with its separate
   demo profile. Run `Restore Old.command` to stop the fixture Next process,
   restore the original verified old bundle and simulated entrance registry,
   and reopen the old window. The original project files remain intact, and
   restoring does not delete any cloud copies.

The separate Node helper also supports machine-readable `preview ROOT`, and
`confirm ROOT --confirm [project IDs]` (no IDs means upgrade only; close the
old window first), `cancel ROOT`, `open-current ROOT` and `restore ROOT`.
Invoke it as `node "$ROOT/helper.js" <command> "$ROOT" ...`.

## Scope and limits

- The old and new demo apps only use fixture profiles. Both demo app IDs are
  deliberately distinct from real Open Design and Next. Neither app should be opened
  from a real installation. Mock identity avoids using the actual browser
  profile; the helper never reads old credentials and passes only non-secret
  job references to Next.
- The fake application slot is a real macOS bundle rename on a single volume.
  The journal is synced outside both bundles; a verified old backup remains
  outside the fake Applications directory. A failed readiness receipt triggers
  restore, and the helper can recover a partially completed rename.
- Dock/shortcut/protocol **ownership is modeled** by the fixture
  `entrances.json`. The demo's original shortcut is `Open Current.command`.
  It does not change the real Dock, LaunchServices defaults, Finder aliases,
  file associations, login items, application registrations, or updater.
  The helper reads the signed disposable installed bundle's
  `CFBundleURLTypes` before any network request. It accepts an absent list or
  the supported declared schemes (historical `opendesign`, and the explicitly
  declared `od` demo control). It replaces only those exact owners and leaves
  unrelated modeled associations untouched. A malformed/unsupported plist or
  mismatched ownership yields a durable `stayed-old` outcome before download
  or upload. Rechecks guard against registry changes before commit; recovery
  only compensates the exact recorded write, never clobbering another owner.
  A conflict while recording write intent clears the intent before recovery
  if no registry write occurred. If the registry has changed after a write,
  the old signed bundle is restored and the registry is left untouched with
  an explicit `restored-entrance-conflict` outcome; the direct fixture
  shortcut can still open the old bundle.
  This does not implement real protocol registration/handling.
- The synthetic old preference projection uses the historical locale and
  config storage keys; only a supported locale and light/dark/system theme
  can be applied locally in the new profile. Untagged locale is accepted
  only from the explicitly identified pre-source-marker fixture schema;
  newer automatic/untagged or unsupported values stay at new
  defaults. The separate local receipt is checked before takeover commits.
  No old mixed config, token, identity, path, DB, history or profile is copied
  or added to the cloud manifest. Project files remain opt-in only, and an
  upgrade-only confirmation sends an empty project scope.
- The local ZIP is pinned and the code signature and arm64 app identity are
  verified. Ad-hoc demo signing is not a Developer ID / notarization trust
  chain. The helper is an independent local Node program, not a signed
  production recovery installer.
- One fixture supports one consent transaction. Use a newly built fixture to
  repeat a flow. A server job may remain after interruption; its upload tickets
  expire and recovery does not remove already-imported copies.
- Production work still needs the real old client activity, daemon API and
  `od` CLI integration, real project eligibility/export, system association
  migration, process/update coordination, trusted release metadata, durable
  scoped authorization/retry, and per-platform installer/recovery acceptance.
