# OpenGame Template Hosting & Prism CMS Boundary Rules

Rules in this file apply to all game templates under `templates/games/`, `templates/game-edits/`, `templates/game-downloads.json`, and any sync or publication into the Prism `game-templates` CMS resource.

> Note: Keep this file in `templates/` rather than inside `templates/games/`. `scripts/game-template-publication.ts` (`planGameTemplates`) treats every non-dot entry directly under `templates/games/` as a game template ID.

## Internal vs. Public Hosting Boundary (Anti-Scraping Policy)

To reduce bulk scraping via the Prism public CDN while keeping public website playback fast and reliable, Prism CMS assets **must strictly separate editable source projects from public runtime artifacts** (note that repository-published R2 bundles referenced by `templates/game-downloads.json` are managed separately under [docs/repository-storage.md](../docs/repository-storage.md)):

| Prism CMS Field | Asset Class | Required Visibility & Origin | Rules |
| --- | --- | --- | --- |
| `source` | Editable source project ZIP (`index.html`, `src/`, `vendor/`, `game.json`, `provenance.json`, `cover.webp`, etc.) | **Internal only** (`prism resources files upload --visibility internal`, served from `APP_PRISM_INTERNAL_ORIGIN`) | Never upload raw source project ZIPs with `--visibility public` to `https://r.open-design.ai/files/`. Never reference internal URLs in public-facing preview fields. |
| `url` | Compiled/bundled runtime-only playable HTML artifact (public website iframe playback) | **Public CDN** (`prism resources files upload --visibility public --mime text/html`, served from `https://r.open-design.ai/files/<sha256>`) | Must be a standalone, self-contained, minified runtime-only HTML artifact. Strip template catalog metadata (`game.json`, `provenance.json`, `cover.webp`, `README.md`), while preserving required third-party license/copyright notices (such as vendored `vendor/LICENSE-three.txt`) embedded inside the HTML comment header before omitting standalone license files. Never point a visible template's `url` to `APP_PRISM_INTERNAL_ORIGIN` or to an internal ZIP-loader `#<sourceHash>` URL. |
| `coverImageUrl` | Template cover image | **Public CDN** (`https://r.open-design.ai/files/<sha256>`) | Always public CDN; matches Schema pattern `^https://r\.open-design\.ai/files/[a-f0-9]{64}$`. |

## Publication Checklist for Visible Prism `game-templates`

Before publishing any new or updated visible game template to Prism `dev/default` (and before requesting `prod` approval):

1. **Public playable `url`**: Points directly to a verified `https://r.open-design.ai/files/<sha256>` standalone playable HTML (`HTTP 200`, `Content-Type: text/html`), with zero runtime JS errors, zero failed asset requests, and zero references to internal hostnames or stripped metadata files when loaded both directly and inside a sandboxed `<iframe>`.
2. **Internal `source` preserved**: Remains on `APP_PRISM_INTERNAL_ORIGIN` (`--visibility internal`) for Studio Remix and internal editing workflows; never overwritten with a public source ZIP URL.
3. **Complete card metadata**:
   - `orientation` (`portrait` or `landscape`) matches the template's `game.json`.
   - `seo` (`title`, `description`, `keywords`) is populated for all 11 configured locales (`de`, `en`, `es`, `fr`, `it`, `ja`, `ko`, `pt-br`, `ru`, `tr`, `zh-CN`).
4. **Sync safety**: `scripts/deploy-game-templates-dev.py` updates internal `source` archives and only overwrites `url` when `url` is empty or matches the internal ZIP-loader pattern (`<internal-files>/<player>#<digest>`). Once a template's `url` points to a public standalone HTML on `https://r.open-design.ai/files/<sha256>`, subsequent dev syncs preserve that public `url`; whenever gameplay changes in Git, rebuild and update the public playable HTML in Prism as part of the release.
