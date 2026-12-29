# Maintaining the OpenDesign Game SDK Capability Ledger

This document defines the **Single Source of Truth (SSoT)** boundary, update workflow, and automated drift guards for `docs-site/`.

## 1. Two-Layer Single Source of Truth

Do not duplicate facts manually across Feishu docs, PR descriptions, Skill references, and HTML pages. Keep each fact in exactly one authoritative home:

| Layer | Authoritative Source | What Lives There | How It Stays in Sync |
| :--- | :--- | :--- | :--- |
| **Code facts** | `packages/opengame-sdk/`, `shared/game-sdk/`, `studio/src/super-agent/gamePublish/` | Published platform IDs (`ENABLED_PUBLISH_PLATFORMS`), `sdkVersion`, exported modules, method signatures, package size limits (`PLATFORM_LIMIT_MB`, `PLAYGAMA_MAX_ARCHIVE_MB`) | Verified against `capabilities.json` by `npm run check:drift` (and CI when wired) |
| **Product & channel ledger** | `docs-site/data/capabilities.json` | Support maturity (`ga` / `beta` / `partial` / `in-progress` / `planned` / `wishlist`), per-cell status & plain-language notes, revenue share, qualification/KYC notes, Super Agent prompt examples, wishlist candidates, changelog | `npm run sync` generates **all** downstream surfaces from this single JSON file |

**Never hand-edit generated outputs (all gitignored and rebuilt by `npm run sync` / `build`):**
- `docs-site/docs/*.mdx`, `docs-site/docs/api/*.mdx`, `docs-site/docs/platforms/*.mdx` (overwritten by `sync-content.mjs`)
- `docs-site/docs/public/*` (`llms.txt`, `llms-full.txt`, `sitemap.md`, `capabilities.json`, `pages/*.md`, `<route>.md`, referenced `design-system/*` + notices, `platform-logos/*`)
- `docs-site/dist/*`

> If you need a bespoke long-form guide page that is not generated from `capabilities.json`, add it under a dedicated folder (e.g. `docs/guides/<topic>.mdx`) and register it in `rspress.config.ts`.

## 2. When to Update `capabilities.json` (Same-PR Rule)

Update `docs-site/data/capabilities.json` **in the same PR** whenever you:

1. **Add or remove a publish target** in `studio/src/super-agent/gamePublish/platforms.ts` (`ENABLED_PUBLISH_PLATFORMS`).
2. **Ship or change SDK bridge injection** in `shared/game-sdk/*-bridge.ts` (update `autoInject`, `status`, affected `capabilities.<module>`, and `changelog`).
3. **Add or change public methods / return types** in `packages/opengame-sdk/src/` (update `modules[].methods`, `returnShape`, `example`, and `meta.version` if `sdkVersion` bumped).
4. **Verify a real-device milestone** (e.g., SUD iOS ad pull moves from `blocked` to `supported`) — update cell `state`, `note`, `lastVerified`, and add a `changelog` row.
5. **Confirm external channel policy changes** (size limit, rev-share, qualification, KYC) — verify against official docs first; never invent fixed rev-share figures when a platform does not publish one.

## 3. Standard Update Steps

```bash
# 1. Edit only the single source file
$EDITOR docs-site/data/capabilities.json

# 2. Validate schema, sprite/platform icons, 0 literal hex colors, 0 native <select>, 0 internal jargon
cd docs-site
npm run check

# 3. Cross-check against repository source code (or --ref=origin/main before rebasing)
npm run check:drift

# 4. Sync MDX + Markdown twins and run full SSG build
npm run build

# 5. Preview locally (HMR)
npm run dev
```

## 4. Public Copy Hygiene Rules

Because `docs-site/` is user- and creator-facing (and feeds `llms.txt` to external AI tools):

- **No internal plumbing**: never include PR numbers, commit SHAs, branch/worktree names, internal test counts, source filenames, internal error/lint codes (`AD001–AD004`), internal demo account names, or developer jargon (`联调`, `错误码`, `无 DOM`).
- **Global-first regional wording**: OpenDesign serves global users. Use `全球` / `国际` / `中国` (or `中国大陆` for mainland filing rules) and region enum values `global` / `china` / `both` — never China-centric `海外` / `国内` (enforced by `check.mjs`).
- **No fabricated data**: keep wishlist baseline votes at `0` until connected to a real backend or public GitHub Issues API.
- **No fake support claims**: distinguish clearly between:
  - `supported` (`✓`): runtime SDK is actually wired and working in exports.
  - `partial` (`◐`): adapter source exists or partial feature works, or export auto-injection is still pending.
  - `blocked` (`⋯`): code shipped, waiting on external platform config / real-device verification.
  - `planned` (`○`): on roadmap, no shipped runtime adapter yet.
  - `unsupported` (`—`): pure H5 export without SDK or platform does not offer this capability.
- **Keep design tokens single-source**: `theme/index.css` imports `packages/design-system/tokens.css` directly; never add literal hex colors or native `<select>` elements (use `@base-ui/react`).

## 5. Recommended Ownership & CI Integration (Once Deployment Is Chosen)

1. **CODEOWNERS**: assign SDK / Game Publish owners to `docs-site/data/capabilities.json`.
2. **PR Gate (wired in `.github/workflows/ci.yml`)**: `Source checks` runs `npm --prefix docs-site ci`, `check:drift`, and `build` automatically whenever `docs-site/**`, `packages/opengame-sdk/**`, `shared/game-sdk/**`, or `studio/src/super-agent/gamePublish/**` changes.
3. **Static Hosting**: deploy `docs-site/dist/` on merge to `main` (Cloudflare Pages, GitHub Pages, or internal R2/CDN — clean URLs and `404.html` are already emitted).
4. **Live Wishlist**: replace `0`-seeded static votes with either public GitHub Issues matched by `[Platform]` / `[SDK]` title prefixes (visitor new-issue URLs must omit `labels=` so users without repository triage permissions do not hit 404) or a small internal voting endpoint.
5. **Skill & Agent reuse**: once hosted (or via repo read), Super Agent skills and `game-sdk.md` can link directly to `capabilities.json` / `/llms.txt` instead of duplicating platform support tables.
