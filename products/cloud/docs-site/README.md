# OpenDesign Game SDK Docs

Static documentation and capability matrix site for `window.OpenDesignGameSDK`, built with **Rspress v2** (React 19 + MDX), **@base-ui/react**, and the repository's shared **OpenDesign design system** (`packages/design-system/ui.css`).

Kept as an isolated package inside `docs-site/` so the root `package.json` and `package-lock.json` remain untouched.

## Commands

```bash
cd docs-site
npm ci
npm run dev          # Syncs data/capabilities.json -> MDX + assets and serves http://127.0.0.1:4190
npm run build        # Syncs and builds static SSG output to docs-site/dist/
npm run check        # Validates schema, GFM tables, URLs, slugs, icons, tokens, and Base UI hygiene
npm run check:drift  # Cross-checks platforms, sdkVersion, bridge contracts, and package limits against repo code
npm run preview      # Serves the built static output locally
```

## Single Source of Truth

Edit `data/capabilities.json` to update platforms, capability states, API modules, Super Agent prompt examples, wishlist candidates, or changelog items, then run `npm run sync` (automatically executed by `dev` and `build`). Generated MDX pages under `docs/` and static files under `docs/public/` are gitignored; keep any future hand-authored guides in a separate subfolder such as `docs/guides/`. See [MAINTAINING.md](./MAINTAINING.md) for the full SSoT boundary, same-PR update workflow, and CI integration guide.

## Agent-Friendly Endpoints

- `/llms.txt` — Site index in Markdown
- `/llms-full.txt` — Full documentation bundle in plain text
- `/sitemap.md` — Markdown sitemap
- `/capabilities.json` — Structured capability ledger JSON
- `/pages/<slug>.md` and `<route>.md` — Per-page plain-text Markdown twins

## Acknowledgements

- Documentation site built with [Rspress](https://rspress.dev/) and accessible primitives from [Base UI](https://base-ui.com/).
- Interface tokens, fonts, icons, and shared marks are sourced from `packages/design-system/` (synced with matching license and attribution files into `dist/design-system/`):
  - Remix Icon sprite: [remix-icon-LICENSE.txt](../packages/design-system/remix-icon-LICENSE.txt) · [remix-icon-NOTICE.txt](../packages/design-system/remix-icon-NOTICE.txt)
  - Shared fonts: [NOTICES.txt](../packages/design-system/fonts/NOTICES.txt)
  - Shared platform marks: [NOTICE.md](../packages/design-system/platforms/NOTICE.md) · [sources.json](../packages/design-system/platforms/sources.json)
  - AI provider marks: [NOTICE.md](../packages/design-system/providers/NOTICE.md) · [sources.json](../packages/design-system/providers/sources.json)
- Additional game platform logos stored under `docs-site/assets/platforms/` are documented in [NOTICE.md](./assets/platforms/NOTICE.md) and [sources.json](./assets/platforms/sources.json). Trademarks belong to their respective owners.
