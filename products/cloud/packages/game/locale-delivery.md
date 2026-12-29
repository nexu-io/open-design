# Game locale and community data delivery

The Studio, npm and hosted builds write a separate `packages/game/locale-assets/manifest.json`.
Each entry in `assets` gives the file name relative to the manifest, its public URL,
SHA-256 and byte count. The `versions` table maps each non-English locale to its
core JSON digest. Core JSON lists the feature digests and the hashed message keys
that select them. The [compiler](src/locales/plugin.ts) applies the Studio manifest
in declaration order. Translation and interpolation use full keys. The workspace
uses a separate offline index of authored message hashes to recognize product
guidance before any locale loads, including on a cold English mount.

The Game server ships the generated manifest and its JSON files. Build the server
and the product from the same revision. The standalone client reads the manifest
URLs directly. For mounted clients, forward anonymous
`GET /api/game/games/locales/<sha256>.json` to
`GET /cloud-api/games/locales/<sha256>.json` on the Game backend without a
session or an assertion. Preserve the response bytes and the public one-year
immutable cache policy. Only the listed files with matching lengths and
SHA-256 digests are served. Missing or invalid files return an uncached 404.

## Package rollback

The [archive manifest](locale-archive/manifest.json) keeps one entry in
`sources` for each signed package still in use or eligible for rollback.
A backend-only upgrade must preserve the active package too. The compiler
combines the current catalog with every pinned digest, including lazy feature
and community files. It reuses current bytes and reads each remaining digest
once from the archive. Missing, non-regular or corrupt required files fail the
build. Both backend images copy the resulting `locale-assets` directory.

The generated `assets` list contains each digest once. The existing
`rollbackOnly: true` flag means the file comes exclusively from the archive,
even if an active signed package needs it. Current files shared with a pin
remain unmarked. Only the current catalog supplies `versions` and client
imports. Leftover files outside the manifest remain inaccessible.

1. Before activating a package or replacing its backend, ensure every active
   and rollback version is pinned. Record the exact `version` and `source`
   from its signed `release.json`. Build that source independently with
   `node packages/game/src/locales/plugin.ts`. Pin the sorted SHA-256 values
   from its generated `assets`, excluding entries marked `rollbackOnly` so
   the package does not inherit earlier pins. Check the signed JavaScript's
   core and community digests and follow every core file's `packs[].version`.
2. Copy each missing file verbatim from the independent build or the public
   locale endpoint into `locale-archive/<sha256>.json`. Verify the raw bytes
   against the digest. Repeat this when a later edit stops generating a
   previously shared file.
3. Update the [route test](../../tests/cloud/game-locales.test.ts) with the
   independent build's SHA-256 of the sorted digests joined by LF without a
   trailing newline. Run `node --test tests/cloud/game-locales.test.ts` and
   verify all pinned URLs against the built server before the switch.
4. Remove a pin only after the package is inactive everywhere served by this
   backend and its rollback window has closed. Delete only archive files no
   remaining pin needs, then rerun the same checks.

## Development and community data

The Game dev server serves the same generated data at the product path. Both
clients verify each digest before applying it. Offline or during a version
mismatch, entry labels remain localized and other messages use the source text.
Reconnection retries the active locale.

The mounted community tab reads `GET /api/game/games/community-feed` through
the Game client. Forward `locale`, `limit` (1–30), `offset` and repeated `id`
parameters. The first page includes the ordered filter index, both leaderboard
windows, recorded counts and the viewer's marks. The renderer requests missing
IDs in batches of ten as readers scroll, filter or open a post. Only requested
posts and board leads include translations. English and Simplified Chinese live
on each post. Reads use the existing optional session and private no-store
response policy. Writes still require sign-in. Unpaged requests retain the
standalone Studio contract. When a mounted request receives a full snapshot
without a page index, the reader loads the active language's community JSON
through the same verified locale route. Paged reads skip that extra download.

The API coalesces concurrent translation reads per allowlisted locale. Its LRU
cache holds up to four packs and 1 MiB of UTF-8 JSON in total, expires entries
after five minutes and rejects individual packs larger than 512 KiB. Missing
or oversized packs leave English and Simplified Chinese available.

A failed first read keeps three offline posts or the previous public snapshot.
Retry reloads the snapshot. External game remix briefs are a separate packaged
JSON asset read at send time. If unavailable, the prompt uses the credited card
and the next send retries.
