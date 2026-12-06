# Agent Guide

- Validate changes with `pnpm guard`, `pnpm typecheck`, and `pnpm --filter <package> test|build`.
- Local dev lifecycle: `pnpm tools-dev`; packaged builds: `pnpm tools-pack`.
- Run `pnpm install` after changing package manifests or workspace layout.
- Never include `Co-authored-by` trailers in git commits.
