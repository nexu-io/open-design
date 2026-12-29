# web/AGENTS.md

React 19 + Vite + Zustand + `react-router` v7. The same bundle runs in the
browser, in the desktop renderer and inside the mounted OpenDesign product
(`packages/opentv/`). Root [AGENTS.md](../AGENTS.md) still applies.

## Checks

```bash
npm run typecheck:web
npm run lint:ui        # odui-lint on changed files
npm run lint:icons     # icons come from open-design-ui/icons only
npm run build          # desktop budgets and browser tests read web/dist
npm --prefix packages/opentv run build   # when a change reaches the mounted product
```

Browser regression tests run headless Chrome from `npm run test:offline`. Set
`CHROME_PATH` if Chrome is not in a default location. For a UI change, attach
before and after screenshots to the PR. Headless Playwright captures are fine.

## Rules the harness enforces

- **Copy.** Add every string to both [i18n/en.ts](src/i18n/en.ts) and
  [i18n/zh.ts](src/i18n/zh.ts) and render it with `useI18n()`. No CJK literals
  in components and no `locale === 'zh'` branches.
- **Requests.** Add endpoints to [api/client.ts](src/api/client.ts) on top of
  `apiFetch` in [api/transport.ts](src/api/transport.ts). Do not call `fetch`
  or hard-code `/api/...` paths in components. Inside the mounted product,
  `apiFetch` sends requests through the host and stops them on unmount.
- **Tracking.** Emit only through [tracking/tracert.ts](src/tracking/tracert.ts)
  and register each `(area, element)` pair in `shared/tracking-registry.ts`.
  Build outbound CTAs with `AttributedOutboundLink`.

## Common mistakes

- **Startup bundle.** `entryJs` and `entryCss` in `desktop/scripts/budgets.cjs`
  cap what `index.html` loads. Add pages and heavy modals through
  `lazyWithRetry` in [router/lazyPages.ts](src/router/lazyPages.ts), and keep
  large libraries such as `three` out of the entry chunk.
- **State.** Put shared actions, and the single `element_clicked` emit for them,
  in `src/store/useAppStore.ts` rather than in each button.
- **Routing.** Routes use HTML5 history paths, not hashes. Add path mapping and
  fallback cases for a new top-level route to `tests/router-spa.test.ts`.
- **Layout.** Check narrow windows and both locales. English strings usually run
  longer than Chinese ones.
