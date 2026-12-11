# Local in-place upgrade demo (macOS arm64)

This is an explicit, separate demo build. It does **not** run the normal
packaged entry, web/daemon, updater, release feed, or a real installed app.
The old activity window represents the old client's project home using
generated sample projects. It is not a production migration integration.

## Run

1. Start a **local** Motion migration-demo receiver on
   `http://127.0.0.1:4173` with its isolated synthetic database and build its
   local Next arm64 signed demo ZIP. Set `MOTION_MIGRATION_DEMO_FFMPEG` for the demo receiver to the
   pinned local FFmpeg executable. The receiver fails closed if media
   cannot be decoded.
2. Serve only that ZIP on a loopback HTTP endpoint. Pin its SHA512 hex digest
   (obtain it from the verified local build, not the download response).
3. In the matching **Next demo source checkout**, use the pinned Node and
   installed esbuild dependency to bundle the offline checker (choose a fresh
   disposable output directory):

   ```sh
   node_modules/.bin/esbuild scripts/migration-demo-preflight.ts \
     --bundle --platform=node --target=node24 --format=cjs \
     --outfile="$CHECKER"
   ```

   Use local verified absolute paths and SHA256 digests for the checker and
   the pinned FFmpeg executable. No checker is downloaded at runtime. Then
   in the old repository run:

   ```sh
   pnpm --filter @open-design/desktop migration-demo:build \
     http://127.0.0.1:43520/next.zip "$NEXT_SHA512" \
     "$CHECKER" "$CHECKER_SHA256" "$FFMPEG" "$FFMPEG_SHA256"
   ```

   The final line prints a new disposable root. Both the fake installed slot
   and separate recovery program are under this root; the Next demo profile
   is a second newly created OS temporary directory.
4. Run the root's `Open Current.command`. In the activity choose one or
   both eligible projects or explicitly select **upgrade only**. Design,
   Deck, Game, local-only and missing-resource fixtures show a stay-on-old
   reason and cannot be selected. Before confirmation,
   the synthetic ZIP manifests have already been generated in the fixture;
   the checker inspects frozen ZIP bytes offline before selection and again
   before upload. No project contents leave the process before consent.
5. The helper downloads and verifies the Next ZIP, pairs the independently
   launched Next session against the local server (mock dev identity through
   Next's auth handoff), uploads only the confirmed ZIPs, waits for the cloud
   receipt, closes the old demo window, and replaces the fake slot. Next
   starts from that exact slot and the helper validates its readiness receipt.
6. Close Next and use `Open Current.command` to reopen it with its separate
   demo profile. Run `Restore Old.command` to stop the fixture Next process,
   restore the original verified old bundle and simulated entrance registry,
   and reopen the old window. The original project files remain intact, and
   restoring does not delete any cloud copies.

The separate Node helper also supports machine-readable `preview ROOT`
(returning `projects` and `stayOnOld`), and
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
- The local ZIP is pinned and the code signature and arm64 app identity are
  verified. Ad-hoc demo signing is not a Developer ID / notarization trust
  chain. The helper is an independent local Node program, not a signed
  production recovery installer.
- One fixture supports one consent transaction. Use a newly built fixture to
  repeat a flow. A server job may remain after interruption; its upload tickets
  expire and recovery does not remove already-imported copies.
- The checker supports a conservative native Motion subset and never
  executes project scripts. The independent receiver verifies exact frozen
  bytes and enforces the same gate before writing a cloud copy.
- Production work still needs the real old client activity, daemon API and
  `od` CLI integration, real project eligibility/export, system association
  migration, process/update coordination, trusted release metadata, durable
  scoped authorization/retry, and per-platform installer/recovery acceptance.
