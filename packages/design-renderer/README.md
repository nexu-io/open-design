# Design artifact renderer

Source-distributed browser package for the existing OpenDesign artifact
formats. The consuming bundler (Next or Vite) compiles the TypeScript.
React is supplied by the host, not bundled; the legacy single-file JSX
document separately loads its original React 18/Babel runtime in the iframe.

Use `artifactRendererRegistry.resolve({ file, isDeckHint })` to select the
legacy renderer. Use `buildSrcdoc(source, { deck, baseHref })` for HTML/decks,
`buildReactComponentSrcdoc(source, { title })` for standalone JSX/TSX, and
`renderMarkdownToSafeHtml(source)` for Markdown. Mount documents with
`SandboxedPreviewFrame` (`srcDoc` or a host-resolved `src`). For Markdown, the host must rewrite relative images and links to authorized
artifact resources rather than resolving them against the app shell. SVG and
native media use browser image/media elements; a registry miss is not an HTML fallback.

The host owns file and dependency resolution, layout, loading/error states,
deck controls, permissions, editing, publishing, and persistence. In particular,
**sandboxing is not a network authorization boundary**: hosted previews need
a separate preview origin, scoped assets, and reviewed CSP/network policy
before rendering user content. Do not pass credentials or arbitrary module
URLs to artifact code, or enable same-origin on ordinary previews. The legacy
powered-preview transport is not provided by this package. Any bridge consumer
must validate the sending frame and the active document generation.

This is a read-only rendering boundary, not a cloud project or import API.
