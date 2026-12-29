# Mounted Game media

The npm and hosted builds use content-addressed WebP and SVG URLs under
`https://releases.open-design.ai/open-game/media/sha256/`. The guest sign-in
dialog also plays WebM and MP4 clips from the same prefix, so the shell's
`media-src` must allow it. Sharp cannot measure video, so these lock entries
omit dimensions; each clip's poster WebP records the size. The development
shell uses the original files. The [media lock](media.lock.json) records each
source path, content hash, size, type, dimensions, rights reference and URL.
Both releases retain the lock and the design-system notices under `notices/`.

Vite library mode can inline imports even with `assetsInlineLimit` set to
zero. Both builds check the emitted scripts and styles for Base64 image,
audio and video payloads. The npm and hosted tests also compare the emitted
artwork URLs with the shipped lock. Run `npm run test:game`, then
`npm run build:game:hosted` and `node --test packages/game/hosted.test.mjs`.

The home composer defers the full workspace. In the workspace gallery, the
upper covers determine the space left for the lower row. Each lower cover
and its preview load only when their slot has room in browsers with
`ResizeObserver`. Resizing the pane can reveal more covers.

To change assets, update the original files and provenance first. From the
repository root, run `node packages/game/build/prepare-media.mjs`, review
the lock diff and run `npm run test:game`. The test stages the objects and
intercepts requests locally. Retired community covers have no card
in the catalog. The generator excludes covers without a current credit.
Audio attachments use the waveform helpers without importing sample tracks.

For an approved release, run
`node packages/game/build/prepare-media.mjs "$TMPDIR/game-media"` with a
fresh directory. It checks the lock before writing the upload tree and
`manifest.json`. The URL pathname without the leading slash is the object
key relative to that directory. Identical objects can have multiple sources
with the same attribution.

Review rights before upload. A creator attribution or a brand reference
alone grants no redistribution rights. Serve each approved object with its
recorded Content-Type. Game uses the CDN for ordinary images and backgrounds.
CSS masks and the loading wordmark stay inline, including in the dynamic icon
lookup. This keeps the loading canvas readable for WebGL texture uploads.
No cross-origin read permission or specific Cache-Control header is required.
Allow the media origin in the shell's image policy. Verify object availability
before rolling out the matching product and keep old hashes for rollback.
