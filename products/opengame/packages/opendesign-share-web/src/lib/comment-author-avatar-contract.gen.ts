// Re-exports the generated OD FileViewer.tsx mirror from `@vela/shared`
// (`packages/shared/src/share-viewer-bridge-palette.gen.ts`), which is
// itself generated from `3be4adb86b23dd07e9ba6554ea6e9f58bcbbeef9`,
// `apps/web/src/components/FileViewer.tsx` lines 4425-4444
// (SHA256 27721b117d20a2c1beefdb006641a9fca6ea7c437359ae04dd4ec165eba08c24).
//
// This file used to hand-copy that same palette a second time under a name
// ("...gen.ts") that implied it was itself generated, when only a single
// unit test (`share-bridge-placement.test.ts`) actually verified the two
// copies stayed identical. Re-exporting removes that second copy: there is
// now exactly one source of truth for `COMMENT_AUTHOR_AVATAR_COLORS` /
// `commentAuthorAvatarColor`, and the parity test still passes (now
// trivially, since both its imports resolve to the same values).
//
// Both ends of the share contract draw the same person the same way, so
// this is the OD client's frozen palette and hash verbatim. Do not re-pick
// colors here, and do not "improve" the hash: `share-contract.gen.ts`
// freezes `authorKey`'s length and casing precisely because both ends index
// a fixed palette with it, and a second implementation is how one surface
// silently renders another color.
export {
  COMMENT_AUTHOR_AVATAR_COLORS,
  commentAuthorAvatarColor,
} from "@vela/shared";
