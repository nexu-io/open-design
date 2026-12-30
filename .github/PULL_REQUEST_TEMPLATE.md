## Summary

<!-- Describe what changed and why. -->

## Deployment Impact

- [ ] Does **not** touch `products/cloud/`
- [ ] Touches `products/cloud/` (**deploys to merged-site `open-design.ai/studio` from `next`** — do **not** mark "Nothing deploys" even for source-sync PRs)

## Verification

- [ ] Unit / lint / typecheck passed
- [ ] **If touching `products/cloud/`** (AI/automated review alone is not sufficient for release sign-off):
  - [ ] Verified in the **merged-site target build** (`open-design.ai/studio`), not only standalone `opengame` Test
  - [ ] Real model turn works (guards against edge/gateway `X-Internal-Token` auth failures)
  - [ ] Same-origin download returns `HTTP 200` with valid bytes in a context logged in only to `open-design.ai/studio` (not `apps.open-design.ai`)
  - [ ] Outbound channel card links point to `open-design.ai/studio/...` (`0` stale `apps.open-design.ai` links)
  - [ ] Odi & SuperAgent chat UI checked under Tailwind v4 Preflight (bubble inner padding + Markdown `<li>` markers)

## Rollback

<!-- Explain how to revert safely. -->
